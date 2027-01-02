<?php

declare(strict_types=1);

use App\Models\DeletedAccount;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\Session;
use App\Models\User;
use Database\Factories\DocumentRequestFactory;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;

beforeEach(function (): void {
    Storage::fake();
    Notification::fake();
});

function demoUser(): User
{
    return User::query()->where('email', 'alex@example.com')->sole();
}

it('restores the demo account after testers changed it', function (): void {
    $demo = User::factory()->create([
        'email'    => 'alex@example.com',
        'password' => 'changed-by-tester',
    ]);
    $demo->forceFill(['free_requests_used' => 5])->save();
    issueSessionFor($demo);

    $request = DocumentRequestFactory::new()->create(['owner_id' => $demo->getKey(), 'title' => 'Left by a tester']);
    $item    = $request->items()->create(['label' => 'File', 'position' => 1]);
    Storage::put('tester/file.pdf', 'pdf');
    $item->document()->create([
        'storage_key'   => 'tester/file.pdf',
        'original_name' => 'file.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 3,
        'sha256'        => hash('sha256', 'pdf'),
        'uploaded_at'   => now(),
    ]);

    $this->artisan('demo:reset')->assertSuccessful();
    $this->artisan('storage:cleanup')->assertSuccessful();

    $restored = demoUser();

    expect(Hash::check('alex7890', $restored->password))->toBeTrue()
        ->and($restored->email_verified_at)->not->toBeNull()
        ->and($restored->free_requests_used)->toBe(0)
        ->and(Session::query()->count())->toBe(0)
        ->and(DocumentRequest::query()->where('title', 'Left by a tester')->exists())->toBeFalse()
        ->and(DocumentRequest::query()->where('owner_id', $restored->getKey())->count())->toBe(4)
        ->and(Document::query()->count())->toBe(3);

    Storage::assertMissing('tester/file.pdf');
    Document::query()->pluck('storage_key')->each(fn (string $key) => Storage::assertExists($key));
    $this->assertDatabaseHas('ai_deletion_outbox', ['scope' => 'owner', 'target_id' => $demo->getKey()]);
    expect(DeletedAccount::query()->count())->toBe(0);
    Notification::assertNothingSent();
});

it('creates the demo account when a tester deleted it', function (): void {
    $this->artisan('demo:reset')->assertSuccessful();

    expect(demoUser()->name)->toBe('Alex Nouri');
});

it('leaves every other account alone', function (): void {
    $owner   = User::factory()->create();
    $request = DocumentRequestFactory::new()->create(['owner_id' => $owner->getKey()]);

    $this->artisan('demo:reset')->assertSuccessful();

    expect($owner->fresh())->not->toBeNull()
        ->and(DocumentRequest::query()->where('owner_id', $owner->getKey())->pluck('id')->all())->toBe([$request->getKey()])
        ->and($request->items()->count())->toBe(0);
});

it('cancels a plan a tester started before replacing the account', function (): void {
    $demo         = User::factory()->create(['email' => 'alex@example.com']);
    $subscription = subscribe($demo);
    fakeStripe()->on('DELETE /v1/subscriptions/*', stripeObjectFor($subscription, ['status' => 'canceled']));

    $this->artisan('demo:reset')->assertSuccessful();

    expect(fakeStripe()->sent("DELETE /v1/subscriptions/{$subscription->stripe_id}"))->toHaveCount(1)
        ->and(DB::table('subscriptions')->count())->toBe(0);
});

it('keeps the current demo account when the sample data cannot be restored', function (): void {
    $demo = User::factory()->create(['email' => 'alex@example.com']);
    Storage::shouldReceive('put')->andThrow(new RuntimeException('Storage unavailable.'));

    expect(fn () => $this->artisan('demo:reset')->run())->toThrow(RuntimeException::class);

    expect(demoUser()->getKey())->toBe($demo->getKey());
});

it('runs every day at 03:00 UTC', function (): void {
    $event = collect(app(Schedule::class)->events())
        ->sole(fn ($event): bool => str_contains((string) $event->command, 'demo:reset'));

    expect($event->nextRunDate('2027-01-01 12:00:00')->utc()->toDateTimeString())->toBe('2027-01-02 03:00:00');
});
