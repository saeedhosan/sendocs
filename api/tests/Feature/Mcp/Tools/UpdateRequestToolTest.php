<?php

declare(strict_types=1);

use App\Mcp\Servers\SendocsServer;
use App\Mcp\Tools\UpdateRequestTool;
use App\Models\User;
use Database\Factories\DocumentRequestFactory;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

beforeEach(function (): void {
    Storage::fake();
    $this->owner   = User::factory()->create();
    $this->server  = SendocsServer::actingAs(withMcpWriteScope($this->owner));
    $this->request = DocumentRequestFactory::new()->for($this->owner, 'owner')->create(['title' => 'Tax']);
    uploadMcpDocument($this->request, 'Passport');
    $this->uploaded = $this->request->items()->sole();
    $this->waiting  = $this->request->items()->create(['label' => 'Bank statement', 'position' => 2]);
});

it('renames the request and an item without a file', function (): void {
    $this->server->tool(UpdateRequestTool::class, [
        'requestId' => $this->request->getKey(),
        'title'     => ' Tax  2026 ',
        'items'     => [['id' => $this->waiting->getKey(), 'label' => ' Pay  slip ']],
    ])
        ->assertName('requests_update')
        ->assertHasNoErrors()
        ->assertStructuredContentPaths(['title' => 'Tax 2026', 'items.0.label' => 'Passport', 'items.1.label' => 'Pay slip'])
        ->assertStructuredContentMissingPath('items.0.document.downloadUrl');

    expect($this->request->fresh()->title)->toBe('Tax 2026')
        ->and($this->waiting->fresh()->label)->toBe('Pay slip');
});

it('keeps what is left out', function (array $change, string $title, string $label): void {
    if (isset($change['items'])) {
        $change['items'][0]['id'] = $this->waiting->getKey();
    }

    $this->server->tool(UpdateRequestTool::class, ['requestId' => $this->request->getKey(), ...$change])->assertHasNoErrors();

    expect($this->request->fresh()->title)->toBe($title)
        ->and($this->waiting->fresh()->label)->toBe($label);
})->with([
    'only the title' => [['title' => 'Visa'], 'Visa', 'Bank statement'],
    'only an item'   => [['items' => [['label' => 'Pay slip']]], 'Tax', 'Pay slip'],
]);

it('saves nothing when one item cannot be renamed', function (Closure $itemId, string $message): void {
    $this->server->tool(UpdateRequestTool::class, [
        'requestId' => $this->request->getKey(),
        'title'     => 'Visa',
        'items'     => [
            ['id' => $this->waiting->getKey(), 'label' => 'Pay slip'],
            ['id' => $itemId(), 'label' => 'Licence'],
        ],
    ])->assertHasErrors([$message]);

    expect($this->request->fresh()->title)->toBe('Tax')
        ->and($this->waiting->fresh()->label)->toBe('Bank statement');
})->with([
    'it has a file'            => [fn (): string => test()->uploaded->getKey(), '"Passport" already has a file, so it cannot be renamed.'],
    'it is of another request' => [
        fn (): string => DocumentRequestFactory::new()->for(test()->owner, 'owner')->create()
            ->items()->create(['label' => 'Other', 'position' => 1])->getKey(),
        'Not found.',
    ],
]);

it("reports another owner's request exactly like a missing one", function (): void {
    $foreign = DocumentRequestFactory::new()->create(['title' => 'Foreign']);

    foreach ([$foreign->getKey(), (string) Str::uuid7()] as $id) {
        $this->server->tool(UpdateRequestTool::class, ['requestId' => $id, 'title' => 'Mine'])->assertHasErrors(['Not found.']);
    }

    expect($foreign->fresh()->title)->toBe('Foreign');
});

it('refuses invalid arguments', function (array $arguments): void {
    $this->server->tool(UpdateRequestTool::class, ['requestId' => $this->request->getKey(), ...$arguments])->assertHasErrors();

    expect($this->request->fresh()->title)->toBe('Tax');
})->with([
    'nothing to change' => [[]],
    'blank title'       => [['title' => ' ']],
    'title null'        => [['title' => null, 'items' => []]],
    'item without id'   => [['title' => 'Visa', 'items' => [['label' => 'Pay slip']]]],
    'id not a uuid'     => [['title' => 'Visa', 'requestId' => 'nonsense']],
]);
