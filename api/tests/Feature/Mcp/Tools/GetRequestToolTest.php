<?php

declare(strict_types=1);

use App\Mcp\Servers\SendocsServer;
use App\Mcp\Tools\GetRequestTool;
use App\Models\User;
use Database\Factories\DocumentRequestFactory;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

beforeEach(function (): void {
    Storage::fake();
    $this->owner   = User::factory()->create();
    $this->server  = SendocsServer::actingAs($this->owner);
    $this->request = DocumentRequestFactory::new()->for($this->owner, 'owner')->create();
});

it('shows the request with its waiting and uploaded items', function (): void {
    uploadMcpDocument($this->request, 'Passport');
    $this->request->items()->create(['label' => 'Bank statement', 'position' => 2]);

    $this->server->tool(GetRequestTool::class, ['requestId' => $this->request->getKey()])
        ->assertName('requests_get')
        ->assertHasNoErrors()
        ->assertStructuredContentPaths([
            'id'                            => $this->request->getKey(),
            'status'                        => 'waiting',
            'uploaded'                      => 1,
            'total'                         => 2,
            'items.0.label'                 => 'Passport',
            'items.0.state'                 => 'uploaded',
            'items.0.document.originalName' => 'passport.pdf',
            'items.0.document.sizeBytes'    => 1024,
            'items.1.label'                 => 'Bank statement',
            'items.1.state'                 => 'waiting',
            'items.1.document'              => null,
        ]);
});

it('gives no way to reach the file or the client link', function (): void {
    uploadMcpDocument($this->request, 'Passport');

    $this->server->tool(GetRequestTool::class, ['requestId' => $this->request->getKey()])
        ->assertStructuredContentMissingPath('items.0.document.downloadUrl')
        ->assertDontSee(['private/random-key', $this->request->token_hash]);
});

it("reports another owner's request exactly like a missing one", function (): void {
    $foreign = DocumentRequestFactory::new()->create();

    foreach ([$foreign->getKey(), (string) Str::uuid7()] as $id) {
        $this->server->tool(GetRequestTool::class, ['requestId' => $id])->assertHasErrors(['Not found.']);
    }
});

it('refuses invalid arguments', function (array $arguments): void {
    $this->server->tool(GetRequestTool::class, $arguments)->assertHasErrors();
})->with([
    'id missing'    => [[]],
    'id empty'      => [['requestId' => '']],
    'id not a uuid' => [['requestId' => 'nonsense']],
]);
