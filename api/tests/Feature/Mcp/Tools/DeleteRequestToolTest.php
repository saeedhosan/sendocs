<?php

declare(strict_types=1);

use App\Mcp\Servers\SendocsServer;
use App\Mcp\Tools\DeleteRequestTool;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\User;
use Database\Factories\DocumentRequestFactory;
use Illuminate\Support\Str;

beforeEach(function (): void {
    $this->owner  = User::factory()->create();
    $this->server = SendocsServer::actingAs(withMcpWriteScope($this->owner));
});

it('deletes only the chosen request, with its files', function (): void {
    [$chosen, $other] = DocumentRequestFactory::new()->count(2)->for($this->owner, 'owner')->create()->all();
    uploadMcpDocument($chosen, 'Passport');

    $this->server->tool(DeleteRequestTool::class, ['requestId' => $chosen->getKey()])
        ->assertName('requests_delete')
        ->assertHasNoErrors();

    expect(DocumentRequest::query()->pluck('id')->all())->toBe([$other->getKey()])
        ->and(Document::query()->count())->toBe(0);
    $this->assertDatabaseHas('storage_deletion_outbox', ['storage_key' => 'private/random-key']);
});

it("reports another owner's request exactly like a missing one", function (): void {
    $foreign = DocumentRequestFactory::new()->create();

    foreach ([$foreign->getKey(), (string) Str::uuid7()] as $id) {
        $this->server->tool(DeleteRequestTool::class, ['requestId' => $id])->assertHasErrors(['Not found.']);
    }

    expect($foreign->fresh())->not->toBeNull();
});

it('refuses invalid arguments', function (array $arguments): void {
    $this->server->tool(DeleteRequestTool::class, $arguments)->assertHasErrors();
})->with([
    'id missing'    => [[]],
    'id not a uuid' => [['requestId' => 'nonsense']],
]);
