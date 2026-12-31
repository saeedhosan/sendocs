<?php

declare(strict_types=1);

use App\Mcp\Servers\SendocsServer;
use App\Mcp\Tools\ListRequestsTool;
use App\Models\User;
use Database\Factories\DocumentRequestFactory;
use Illuminate\Testing\Fluent\AssertableJson;

beforeEach(function (): void {
    $this->owner  = User::factory()->create();
    $this->server = SendocsServer::actingAs($this->owner);
});

it('returns an empty page when the owner has no requests', function (): void {
    $this->server->tool(ListRequestsTool::class)
        ->assertName('requests_list')
        ->assertHasNoErrors()
        ->assertExactStructuredContent(['data' => [], 'nextCursor' => null]);
});

it("does not list another owner's requests", function (): void {
    DocumentRequestFactory::new()->create();
    $own = DocumentRequestFactory::new()->for($this->owner, 'owner')->create();

    $this->server->tool(ListRequestsTool::class)
        ->assertStructuredContentCount(1, 'data')
        ->assertStructuredContentPath('data.0.id', $own->getKey());
});

it('shows the upload progress without the items', function (): void {
    $request = DocumentRequestFactory::new()->for($this->owner, 'owner')->create();
    uploadMcpDocument($request, 'Passport');
    $request->items()->create(['label' => 'Bank statement', 'position' => 2]);

    $this->server->tool(ListRequestsTool::class)
        ->assertStructuredContentPaths(['data.0.status' => 'waiting', 'data.0.uploaded' => 1, 'data.0.total' => 2])
        ->assertStructuredContentMissingPath('data.0.items');
});

it('lists revoked and expired requests with their dates', function (): void {
    DocumentRequestFactory::new()->for($this->owner, 'owner')->revoked()->create(['expires_at' => now()->subDay()]);

    $this->server->tool(ListRequestsTool::class)
        ->assertStructuredContentPath('data.0.revokedAt', now()->toIso8601String())
        ->assertStructuredContentPath('data.0.expiresAt', now()->subDay()->toIso8601String());
})->freezeTime();

it('returns 20 requests by default', function (): void {
    DocumentRequestFactory::new()->for($this->owner, 'owner')->count(21)->create();

    $this->server->tool(ListRequestsTool::class)->assertStructuredContentCount(20, 'data');
});

it('pages from the newest request to the oldest', function (): void {
    foreach (['Oldest' => 2, 'Middle' => 1, 'Newest' => 0] as $title => $daysAgo) {
        DocumentRequestFactory::new()->for($this->owner, 'owner')->create(['title' => $title, 'created_at' => now()->subDays($daysAgo)]);
    }

    $cursor = null;

    $this->server->tool(ListRequestsTool::class, ['limit' => 2])
        ->assertStructuredContent(function (AssertableJson $page) use (&$cursor): void {
            $page->where('data.0.title', 'Newest')
                ->where('data.1.title', 'Middle')
                ->where('nextCursor', function (string $next) use (&$cursor): bool {
                    $cursor = $next;

                    return true;
                })
                ->etc();
        });

    $this->server->tool(ListRequestsTool::class, ['limit' => 2, 'cursor' => $cursor])
        ->assertStructuredContentCount(1, 'data')
        ->assertStructuredContentPaths(['data.0.title' => 'Oldest', 'nextCursor' => null]);
});

it('refuses invalid arguments', function (array $arguments): void {
    $this->server->tool(ListRequestsTool::class, $arguments)->assertHasErrors();
})->with([
    'limit too small'     => [['limit' => 0]],
    'limit too large'     => [['limit' => 101]],
    'limit not a number'  => [['limit' => 'many']],
    'broken cursor'       => [['cursor' => 'nonsense']],
    'cursor not a string' => [['cursor' => ['id' => 1]]],
]);
