<?php

declare(strict_types=1);

use App\Mcp\Servers\SendocsServer;
use App\Mcp\Tools\RevokeRequestTool;
use App\Models\Document;
use App\Models\User;
use Database\Factories\DocumentRequestFactory;
use Illuminate\Support\Str;

beforeEach(function (): void {
    $this->owner   = User::factory()->create();
    $this->request = DocumentRequestFactory::new()->for($this->owner, 'owner')->create();
    $this->server  = SendocsServer::actingAs(withMcpWriteScope($this->owner));
});

it('revokes the client link and keeps the files', function (): void {
    $this->freezeSecond();
    uploadMcpDocument($this->request, 'Passport');

    $this->server->tool(RevokeRequestTool::class, ['requestId' => $this->request->getKey()])
        ->assertName('requests_revoke')
        ->assertHasNoErrors()
        ->assertStructuredContent(function ($content): void {
            $content->where('revokedAt', now()->toIso8601String())
                ->missing('items.0.document.downloadUrl')
                ->etc();
        });

    expect($this->request->fresh()->revoked_at)->not->toBeNull()
        ->and(Document::query()->count())->toBe(1);
});

it('keeps the first revocation time when called again', function (): void {
    $this->server->tool(RevokeRequestTool::class, ['requestId' => $this->request->getKey()]);
    $first = (string) $this->request->fresh()->revoked_at;

    $this->travel(1)->hours();
    $this->server->tool(RevokeRequestTool::class, ['requestId' => $this->request->getKey()])->assertHasNoErrors();

    expect((string) $this->request->fresh()->revoked_at)->toBe($first);
});

it("reports another owner's request exactly like a missing one", function (): void {
    $foreign = DocumentRequestFactory::new()->create();

    foreach ([$foreign->getKey(), (string) Str::uuid7()] as $id) {
        $this->server->tool(RevokeRequestTool::class, ['requestId' => $id])->assertHasErrors(['Not found.']);
    }

    expect($foreign->fresh()->revoked_at)->toBeNull();
});
