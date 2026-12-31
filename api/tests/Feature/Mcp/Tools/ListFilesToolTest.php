<?php

declare(strict_types=1);

use App\Mcp\Servers\SendocsServer;
use App\Mcp\Tools\ListFilesTool;
use App\Models\Document;
use App\Models\User;
use Database\Factories\DocumentRequestFactory;
use Illuminate\Testing\Fluent\AssertableJson;

beforeEach(function (): void {
    $this->owner   = User::factory()->create();
    $this->request = DocumentRequestFactory::new()->for($this->owner, 'owner')->create(['title' => 'Tax 2026']);
    $this->server  = SendocsServer::actingAs($this->owner);
});

it("lists only the owner's files, without contents or links", function (): void {
    uploadMcpDocument($this->request, 'Passport');
    $document = Document::query()->sole();
    uploadMcpDocument(DocumentRequestFactory::new()->create(), 'Foreign');

    $this->server->tool(ListFilesTool::class)
        ->assertName('documents_list_files')
        ->assertStructuredContent([
            'data' => [[
                'id'           => $document->getKey(),
                'originalName' => 'passport.pdf',
                'mimeType'     => 'application/pdf',
                'sizeBytes'    => 1024,
                'uploadedAt'   => $document->uploaded_at->toIso8601String(),
                'itemLabel'    => 'Passport',
                'requestId'    => $this->request->getKey(),
                'requestTitle' => 'Tax 2026',
            ]],
            'nextCursor' => null,
        ]);
});

it('pages from the newest file to the oldest', function (): void {
    foreach (['Newest', 'Middle', 'Oldest'] as $daysAgo => $label) {
        uploadMcpDocument($this->request, $label);
        Document::query()->where('original_name', mb_strtolower($label).'.pdf')->update(['uploaded_at' => now()->subDays($daysAgo)]);
    }

    $cursor = null;

    $this->server->tool(ListFilesTool::class, ['limit' => 2])
        ->assertStructuredContent(function (AssertableJson $page) use (&$cursor): void {
            $page->where('data.0.itemLabel', 'Newest')
                ->where('data.1.itemLabel', 'Middle')
                ->where('nextCursor', function (string $next) use (&$cursor): bool {
                    $cursor = $next;

                    return true;
                })
                ->etc();
        });

    $this->server->tool(ListFilesTool::class, ['limit' => 2, 'cursor' => $cursor])
        ->assertStructuredContentCount(1, 'data')
        ->assertStructuredContentPaths(['data.0.itemLabel' => 'Oldest', 'nextCursor' => null]);
});

it('refuses invalid arguments', function (array $arguments): void {
    $this->server->tool(ListFilesTool::class, $arguments)->assertHasErrors();
})->with([
    'limit too large' => [['limit' => 101]],
    'broken cursor'   => [['cursor' => 'nonsense']],
    'made-up id'      => [['cursor' => base64_encode('{"uploaded_at":"2026-12-31 00:00:00","id":"1","_pointsToNextItems":true}')]],
    'made-up date'    => [['cursor' => base64_encode('{"uploaded_at":"soon-ish","id":"019b0000-0000-7000-8000-000000000000","_pointsToNextItems":true}')]],
]);
