<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\DocumentRequests\Actions\DeleteDocument;
use App\DocumentRequests\Actions\UploadDocument;
use App\DocumentRequests\Notifications\RequestCompletedNotification;
use App\Exceptions\ApiException;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\User;
use App\Storage\StorageDeletionOutbox;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

function portalUploadFixture(?string $plan = null): array
{
    $token = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    $owner = User::factory()->create();

    if ($plan !== null && Plan::from($plan)->isPaid()) {
        subscribe($owner, Plan::from($plan));
    }

    $request = DocumentRequest::create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'Tax Documents',
        'token_hash' => hash('sha256', $token),
        'expires_at' => now()->addDays(14),
    ]);

    $items = $request->items()->createMany([
        ['label' => 'Passport', 'position' => 1],
        ['label' => 'Bank Statement', 'position' => 2],
    ]);

    return [$request, $items, $token];
}

function uploadPortal(string $token, string $itemId, UploadedFile $file)
{
    return test()->post(
        "/api/v1/portal/{$token}/items/{$itemId}/file",
        ['file' => $file],
    );
}

function validPdf(string $name = 'document.pdf'): UploadedFile
{
    return UploadedFile::fake()->createWithContent(
        $name,
        "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n",
    );
}

function sizedPdf(int $bytes): UploadedFile
{
    $header = "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n";

    // Pad the file on disk so a 50 MB fixture does not need 50 MB of memory.
    $path   = tempnam(sys_get_temp_dir(), 'sized-pdf');
    $handle = fopen($path, 'wb');
    fwrite($handle, $header);
    ftruncate($handle, $bytes);
    fclose($handle);

    return new UploadedFile($path, 'large.pdf', 'application/pdf', null, true);
}

function seedOwnerStorage(User $owner, int $documentCount, int $sizeBytes): array
{
    $documents = [];
    $created   = 0;

    while ($created < $documentCount) {
        $request = DocumentRequest::create([
            'owner_id'   => $owner->getKey(),
            'title'      => 'Existing storage',
            'token_hash' => hash('sha256', random_bytes(32)),
            'expires_at' => now()->addDays(14),
        ]);

        $itemsInRequest = min(5, $documentCount - $created);

        for ($position = 1; $position <= $itemsInRequest; $position++) {
            $item = $request->items()->create([
                'label'    => "Existing file {$created}",
                'position' => $position,
            ]);
            $storageKey = $request->getKey().'/'.Str::random(32).'.pdf';

            $documents[] = $item->document()->create([
                'storage_key'   => $storageKey,
                'original_name' => 'existing.pdf',
                'mime_type'     => 'application/pdf',
                'size_bytes'    => $sizeBytes,
                'sha256'        => hash('sha256', $storageKey),
                'uploaded_at'   => now(),
            ]);

            $created++;
        }
    }

    return $documents;
}

beforeEach(function (): void {
    Storage::fake();
});

test('uploads one file and returns the updated portal view', function (): void {
    [$request, $items, $token] = portalUploadFixture();

    $response = uploadPortal($token, $items[0]->getKey(), validPdf('passport.pdf'));

    $response
        ->assertOk()
        ->assertJsonPath('status', 'waiting')
        ->assertJsonPath('uploaded', 1)
        ->assertJsonPath('total', 2)
        ->assertJsonPath('items.0.state', 'uploaded')
        ->assertJsonPath('items.0.file.originalName', 'passport.pdf')
        ->assertJsonPath('items.0.file.sizeBytes', strlen("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"))
        ->assertJsonPath('items.1.state', 'waiting')
        ->assertJsonPath('items.1.file', null);

    $document = Document::query()->where('request_item_id', $items[0]->getKey())->firstOrFail();

    expect($document->storage_key)
        ->toStartWith($request->getKey().'/')
        ->and($document->sha256)
        ->toBe(hash('sha256', Storage::get($document->storage_key)));
});

test('emails the owner once, when the last item gets its file', function (): void {
    Notification::fake();
    [$request, $items, $token] = portalUploadFixture();

    uploadPortal($token, $items[0]->getKey(), validPdf())->assertOk();
    Notification::assertNothingSent();

    uploadPortal($token, $items[1]->getKey(), validPdf())->assertOk();

    // A replacement completes the request again, but says nothing new.
    app(DeleteDocument::class)->execute($request->fresh(), $items[1]->getKey());
    uploadPortal($token, $items[1]->getKey(), validPdf())->assertOk();

    Notification::assertCount(1);
    Notification::assertSentOnDemand(
        RequestCompletedNotification::class,
        function (RequestCompletedNotification $sent, array $channels, object $to) use ($request): bool {
            $mail = $sent->toMail($to);

            return $to->routes['mail'] === $request->owner->email
                && $mail->subject      === 'All files received: Tax Documents'
                && str_ends_with($mail->actionUrl, '/requests/'.$request->getKey());
        },
    );
});

test('keeps the last upload when its email cannot be queued', function (): void {
    [$request, $items, $token] = portalUploadFixture();
    uploadPortal($token, $items[0]->getKey(), validPdf())->assertOk();

    Notification::shouldReceive('send')->once()->andThrow(new RuntimeException('queue is down'));

    uploadPortal($token, $items[1]->getKey(), validPdf())->assertOk();

    $documents = Document::query()->get();

    expect($documents)->toHaveCount(2);
    $documents->each(fn (Document $document) => Storage::assertExists($document->storage_key));
});

test('rejects a second upload for the same item and keeps the first file', function (): void {
    [$request, $items, $token] = portalUploadFixture();

    uploadPortal($token, $items[0]->getKey(), validPdf('first.pdf'))->assertOk();

    uploadPortal($token, $items[0]->getKey(), validPdf('second.pdf'))
        ->assertStatus(409)
        ->assertExactJson([
            'error' => [
                'code'    => 'duplicate_upload',
                'message' => 'A file has already been uploaded for this item.',
            ],
        ]);

    expect(Document::query()->where('request_item_id', $items[0]->getKey())->count())->toBe(1);
    Storage::assertCount($request->getKey(), 1);
});

test('returns 404 when the item is not on the resolved request', function (): void {
    [$request, $items, $token] = portalUploadFixture();

    $otherRequest = DocumentRequest::create([
        'owner_id'   => $request->owner_id,
        'title'      => 'Other',
        'token_hash' => hash('sha256', rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=')),
        'expires_at' => now()->addDays(14),
    ]);
    $otherItem = $otherRequest->items()->create([
        'label'    => 'Other file',
        'position' => 1,
    ]);

    uploadPortal($token, $otherItem->getKey(), validPdf())
        ->assertStatus(404)
        ->assertExactJson([
            'error' => [
                'code'    => 'not_found',
                'message' => 'Not found.',
            ],
        ]);

    expect(Document::query()->count())->toBe(0);
});

test('rejects a file over the plan file size cap', function (): void {
    foreach (['free' => 10, 'pro' => 25, 'max' => 50] as $plan => $megabytes) {
        [, $items, $token] = portalUploadFixture($plan);

        uploadPortal($token, $items[0]->getKey(), sizedPdf($megabytes * 1024 * 1024 + 1))
            ->assertStatus(413)
            ->assertExactJson([
                'error' => [
                    'code'    => 'file_too_large',
                    'message' => "The file is larger than {$megabytes} MB.",
                ],
            ]);
    }

    expect(Document::query()->count())->toBe(0);
    Storage::assertEmpty();
});

test('returns the file size error when PHP rejects a file above its upload limit', function (): void {
    [, $items, $token] = portalUploadFixture();

    $file                = validPdf();
    $fileWithUploadError = new UploadedFile(
        $file->getPathname(),
        'large.pdf',
        'application/pdf',
        UPLOAD_ERR_INI_SIZE,
        true,
    );

    uploadPortal($token, $items[0]->getKey(), $fileWithUploadError)
        ->assertStatus(413)
        ->assertExactJson([
            'error' => [
                'code'    => 'file_too_large',
                'message' => 'The file is larger than 10 MB.',
            ],
        ]);

    expect(Document::query()->count())->toBe(0);
    Storage::assertEmpty();
});

test('accepts a file at the plan file size cap', function (): void {
    foreach (['free' => 10, 'pro' => 25, 'max' => 50] as $plan => $megabytes) {
        [, $items, $token] = portalUploadFixture($plan);

        uploadPortal($token, $items[0]->getKey(), sizedPdf($megabytes * 1024 * 1024))->assertOk();
    }

    expect(Document::query()->count())->toBe(3);
});

test('locks the owner row while uploading', function (): void {
    if (DB::connection()->getDriverName() !== 'pgsql') {
        $this->markTestSkipped('PostgreSQL row locks are required.');
    }

    [$request, $items, $token] = portalUploadFixture();

    $queries = [];

    DB::listen(static function (QueryExecuted $query) use (&$queries): void {
        $queries[] = strtolower($query->sql);
    });

    uploadPortal($token, $items[0]->getKey(), validPdf())->assertOk();

    expect(collect($queries)->contains(
        static fn (string $sql): bool => str_contains($sql, 'for update'),
    ))->toBeTrue();
});

test('rejects uploads when Free storage would exceed 250 MB', function (): void {
    [$request, $items, $token] = portalUploadFixture();

    $owner = User::query()->findOrFail($request->owner_id);

    seedOwnerStorage($owner, 10, 25 * 1024 * 1024);

    uploadPortal($token, $items[0]->getKey(), validPdf())
        ->assertStatus(409)
        ->assertExactJson([
            'error' => [
                'code'    => 'storage_limit_exceeded',
                'message' => 'The request owner has reached the storage limit.',
            ],
        ]);

    expect(Document::query()->count())->toBe(10);
    Storage::assertEmpty();
});

test('counts pending deletions until storage cleanup succeeds', function (): void {
    [$request, $items, $token] = portalUploadFixture();

    $owner           = User::query()->findOrFail($request->owner_id);
    $documents       = seedOwnerStorage($owner, 10, 25 * 1024 * 1024);
    $pendingDocument = $documents[0];

    Storage::put($pendingDocument->storage_key, 'pdf');

    DB::transaction(function () use ($pendingDocument, $owner): void {
        app(StorageDeletionOutbox::class)->enqueue([[
            'storage_key' => $pendingDocument->storage_key,
            'owner_id'    => (string) $owner->getKey(),
            'size_bytes'  => $pendingDocument->size_bytes,
        ]]);

        $pendingDocument->delete();
    });

    uploadPortal($token, $items[0]->getKey(), validPdf())
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'storage_limit_exceeded');

    $entry = DB::table('storage_deletion_outbox')
        ->where('storage_key', $pendingDocument->storage_key)
        ->first();

    expect($entry->owner_id)->toBe($owner->getKey())
        ->and($entry->size_bytes)->toBe(25 * 1024 * 1024);

    test()->artisan('storage:cleanup')->assertExitCode(0);

    uploadPortal($token, $items[0]->getKey(), validPdf())->assertOk();
    Storage::assertMissing($pendingDocument->storage_key);
});

test('applies each paid plan storage limit', function (): void {
    foreach (['pro' => 10, 'max' => 50] as $plan => $gigabytes) {
        [$request, $items, $token] = portalUploadFixture($plan);

        $owner = User::query()->findOrFail($request->owner_id);

        seedOwnerStorage($owner, 10, 25 * 1024 * 1024);
        uploadPortal($token, $items[0]->getKey(), validPdf())->assertOk();

        seedOwnerStorage($owner, 1, $gigabytes * 1024 * 1024 * 1024);
        uploadPortal($token, $items[1]->getKey(), validPdf())
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'storage_limit_exceeded');
    }
});

test('rejects a renamed file when its content type disagrees with its extension', function (): void {
    [, $items, $token] = portalUploadFixture();

    uploadPortal(
        $token,
        $items[0]->getKey(),
        validPdf('passport.txt'),
    )
        ->assertStatus(415)
        ->assertExactJson([
            'error' => [
                'code'    => 'unsupported_type',
                'message' => 'That file type is not accepted.',
            ],
        ]);

    expect(Document::query()->count())->toBe(0);
    Storage::assertEmpty();
});

test('strips control characters from uploaded filenames', function (): void {
    [, $items, $token] = portalUploadFixture();

    uploadPortal(
        $token,
        $items[0]->getKey(),
        validPdf("passport\r\nX-Injected: yes.pdf"),
    )
        ->assertOk()
        ->assertJsonPath('items.0.file.originalName', 'passportX-Injected: yes.pdf');

    expect(Document::query()->firstOrFail()->original_name)
        ->toBe('passportX-Injected: yes.pdf');
});

test('returns the same invalid link response for upload requests', function (): void {
    [, $items, $token] = portalUploadFixture();

    $expiredRequest = DocumentRequest::query()
        ->where('token_hash', hash('sha256', $token))
        ->firstOrFail();

    $expiredRequest->update(['expires_at' => now()->subMinute()]);

    uploadPortal($token, $items[0]->getKey(), validPdf())
        ->assertStatus(410)
        ->assertExactJson([
            'error' => [
                'code'    => 'invalid_link',
                'message' => 'This link is no longer valid.',
            ],
        ]);
});

test('returns the generic invalid-link error if the owner is deleted after link resolution', function (): void {
    [$request, $items] = portalUploadFixture();

    User::query()->findOrFail($request->owner_id)->delete();

    try {
        app(UploadDocument::class)->handle($request, (string) $items[0]->getKey(), validPdf());
        test()->fail('Expected a deleted owner to invalidate the magic link.');
    } catch (ApiException $apiException) {
        expect($apiException->errorCode)->toBe('invalid_link')
            ->and($apiException->status)->toBe(410)
            ->and($apiException->getMessage())->toBe('This link is no longer valid.');
    }
});

test('does not require a csrf token or create a session cookie', function (): void {
    [, $items, $token] = portalUploadFixture();

    uploadPortal($token, $items[0]->getKey(), validPdf())
        ->assertOk()
        ->assertCookieMissing(config('session.owner_cookie.name'));
});

test('rate limits uploads to 30 attempts per hour per ip', function (): void {
    [, $items, $token] = portalUploadFixture();

    for ($i = 0; $i < 30; $i++) {
        test()->post(
            "/api/v1/portal/{$token}/items/{$items[0]->getKey()}/file",
        )->assertStatus(422);
    }

    test()->post(
        "/api/v1/portal/{$token}/items/{$items[0]->getKey()}/file",
    )
        ->assertStatus(429)
        ->assertJsonPath('error.code', 'rate_limited');
});

test('cleans up an object if the storage adapter throws after writing it', function (): void {
    [$request, $items, $token] = portalUploadFixture();

    $disk = Storage::disk();
    $key  = null;

    Storage::shouldReceive('putFileAs')
        ->once()
        ->andReturnUsing(function (string $path, UploadedFile $file, string $name) use ($disk, &$key): never {
            $key = $path.'/'.$name;
            $disk->put($key, 'partially-written-object');

            throw new RuntimeException('Storage adapter failed after writing.');
        });

    Storage::shouldReceive('delete')
        ->once()
        ->andReturnUsing(fn (string $storageKey): bool => $disk->delete($storageKey));

    uploadPortal($token, $items[0]->getKey(), validPdf())
        ->assertStatus(500)
        ->assertJsonPath('error.code', 'internal_error');

    expect($key)->toBeString()
        ->and($disk->exists((string) $key))->toBeFalse()
        ->and(Document::query()->count())->toBe(0)
        ->and(DB::table('storage_deletion_outbox')->count())->toBe(0);
});

test('returns an internal error and queues cleanup when object storage rejects an upload', function (): void {
    [$request, $items, $token] = portalUploadFixture();

    Storage::shouldReceive('putFileAs')->once()->andReturn(false);

    uploadPortal($token, $items[0]->getKey(), validPdf())
        ->assertStatus(500)
        ->assertExactJson([
            'error' => [
                'code'    => 'internal_error',
                'message' => 'Something went wrong. Try again.',
            ],
        ]);

    $pendingDeletion = DB::table('storage_deletion_outbox')->sole();

    expect(Document::query()->count())->toBe(0)
        ->and($pendingDeletion->owner_id)->toBe($request->owner_id)
        ->and($pendingDeletion->size_bytes)->toBe(strlen("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"))
        ->and($request->fresh())->not->toBeNull();
});
