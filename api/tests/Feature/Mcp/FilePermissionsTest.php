<?php

declare(strict_types=1);

use App\Mcp\Services\ConnectedApps;
use App\Mcp\Services\FilePermissions;
use App\Models\Document;
use App\Models\User;
use Database\Factories\DocumentRequestFactory;
use Illuminate\Support\Facades\DB;

beforeEach(function (): void {
    $this->owner   = User::factory()->create();
    $this->request = DocumentRequestFactory::new()->for($this->owner, 'owner')->create();
    uploadMcpDocument($this->request, 'Statement');
    $this->document    = Document::query()->sole();
    $this->appId       = storeOAuthTokens($this->owner, 'app');
    $this->permissions = app(FilePermissions::class);
});

function filePermissionRows(): int
{
    return DB::table('mcp_file_permissions')->count();
}

it('allows one app to read one file once the owner agrees', function (): void {
    $question = $this->permissions->ask($this->owner, $this->appId, $this->document);
    expect($this->permissions->allows($this->owner, $this->appId, $this->document))->toBeFalse();

    expect($this->permissions->answer($this->owner, $this->appId, $this->document, $question, true))->toBeTrue()
        ->and($this->permissions->allows($this->owner, $this->appId, $this->document))->toBeTrue()
        ->and($this->permissions->allows($this->owner, storeOAuthTokens($this->owner, 'other'), $this->document))->toBeFalse()
        ->and($this->permissions->allows(User::factory()->create(), $this->appId, $this->document))->toBeFalse();
});

it('does not cover another version of the file', function (): void {
    $this->permissions->answer($this->owner, $this->appId, $this->document, $this->permissions->ask($this->owner, $this->appId, $this->document), true);

    $this->document->update(['sha256' => str_repeat('b', 64)]);

    expect($this->permissions->allows($this->owner, $this->appId, $this->document))->toBeFalse();
});

it('uses up a question, whatever the answer', function (bool $allowed): void {
    $question = $this->permissions->ask($this->owner, $this->appId, $this->document);

    expect($this->permissions->answer($this->owner, $this->appId, $this->document, $question, $allowed))->toBeTrue();
    DB::table('mcp_file_permissions')->delete();

    expect($this->permissions->answer($this->owner, $this->appId, $this->document, $question, true))->toBeFalse()
        ->and(filePermissionRows())->toBe(0);
})->with(['allowed' => true, 'refused' => false]);

it('refuses an answer that is made up, expired, or for another app', function (Closure $question): void {
    expect($this->permissions->answer($this->owner, $this->appId, $this->document, $question->call($this), true))->toBeFalse()
        ->and(filePermissionRows())->toBe(0);
})->with([
    'not an id'   => [fn (): string => 'nonsense'],
    'made up'     => [fn (): string => '0198f6a0-0000-7000-8000-000000000000'],
    'another app' => [fn (): string => $this->permissions->ask($this->owner, storeOAuthTokens($this->owner, 'other'), $this->document)],
    'expired'     => [function (): string {
        $question = $this->permissions->ask($this->owner, $this->appId, $this->document);
        $this->travel(11)->minutes();

        return $question;
    }],
]);

it('keeps one permission when two questions are allowed, and a refusal does not remove it', function (): void {
    $questions = array_map(fn (): string => $this->permissions->ask($this->owner, $this->appId, $this->document), range(1, 3));

    foreach ([true, true, false] as $index => $allowed) {
        $this->permissions->answer($this->owner, $this->appId, $this->document, $questions[$index], $allowed);
    }

    expect(filePermissionRows())->toBe(1);
});

it('forgets permissions and open questions with the app or the file', function (Closure $remove): void {
    $this->permissions->answer($this->owner, $this->appId, $this->document, $this->permissions->ask($this->owner, $this->appId, $this->document), true);
    $open = $this->permissions->ask($this->owner, $this->appId, $this->document);

    $remove->call($this);

    expect(filePermissionRows())->toBe(0)
        ->and($this->permissions->answer($this->owner, $this->appId, $this->document, $open, true))->toBeFalse();
})->with([
    'app disconnected' => [fn () => app(ConnectedApps::class)->disconnect($this->owner, $this->appId)],
    'file removed'     => [fn () => $this->permissions->remove($this->owner, $this->appId, $this->document->getKey())],
    'file deleted'     => [fn () => $this->document->delete()],
]);
