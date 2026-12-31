<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\Mcp\Servers\SendocsServer;
use App\Mcp\Tools\CreateRequestTool;
use App\Models\DocumentRequest;
use App\Models\User;

beforeEach(function (): void {
    $this->owner  = User::factory()->create();
    $this->server = SendocsServer::actingAs(withMcpWriteScope($this->owner));
});

it('creates a request and returns a working client link', function (): void {
    $this->freezeSecond();

    $this->server->tool(CreateRequestTool::class, [
        'title'         => '  Tax   Documents ',
        'items'         => [['label' => 'Passport'], ['label' => ' Bank  statement ']],
        'expiresInDays' => 7,
    ])
        ->assertName('requests_create')
        ->assertHasNoErrors()
        ->assertStructuredContent(function ($content): void {
            $content->where('request.title', 'Tax Documents')
                ->where('request.items.0.label', 'Passport')
                ->where('request.items.1.label', 'Bank statement')
                ->where('link.expiresAt', now()->addDays(7)->toIso8601String())
                ->where('link.url', function (string $url): bool {
                    $this->getJson('/api/v1/portal/'.basename($url))->assertOk();

                    return true;
                })
                ->etc();
        });

    expect(DocumentRequest::query()->sole()->owner_id)->toBe($this->owner->getKey())
        ->and($this->owner->fresh()->free_requests_used)->toBe(1);
});

it('keeps to the plan request quota', function (): void {
    $this->owner->forceFill(['free_requests_used' => Plan::Free->requestQuota()])->save();

    $this->server->tool(CreateRequestTool::class, ['title' => 'Tax', 'items' => [['label' => 'Passport']]])
        ->assertHasErrors(['You have used all request creations available on your current plan.']);

    expect(DocumentRequest::query()->count())->toBe(0);
});

it('refuses invalid arguments', function (array $arguments): void {
    $this->server->tool(CreateRequestTool::class, ['title' => 'Tax', 'items' => [['label' => 'Passport']], ...$arguments])
        ->assertHasErrors();

    expect(DocumentRequest::query()->count())->toBe(0);
})->with([
    'blank title'        => [['title' => '  ']],
    'no items'           => [['items' => []]],
    'items not a list'   => [['items' => 'Passport']],
    'blank label'        => [['items' => [['label' => ' ']]]],
    'more than the plan' => [['items' => array_fill(0, 6, ['label' => 'Passport'])]],
    'expiry too long'    => [['expiresInDays' => 16]],
]);
