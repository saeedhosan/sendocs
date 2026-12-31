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
    $this->waiting = $this->request->items()->create(['label' => 'Bank statement', 'position' => 2]);
});

it('renames the request and an item', function (): void {
    $this->server->tool(UpdateRequestTool::class, [
        'requestId' => $this->request->getKey(),
        'title'     => ' Tax  2026 ',
        'items'     => [['id' => $this->waiting->getKey(), 'label' => ' Pay  slip ']],
    ])
        ->assertName('requests_update')
        ->assertHasNoErrors()
        ->assertStructuredContentPaths(['title' => 'Tax 2026', 'items.0.label' => 'Pay slip']);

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

it('saves nothing when an item is of another request', function (): void {
    $other = DocumentRequestFactory::new()->for($this->owner, 'owner')->create()
        ->items()->create(['label' => 'Other', 'position' => 1]);

    $this->server->tool(UpdateRequestTool::class, [
        'requestId' => $this->request->getKey(),
        'title'     => 'Visa',
        'items'     => [
            ['id' => $this->waiting->getKey(), 'label' => 'Pay slip'],
            ['id' => $other->getKey(), 'label' => 'Licence'],
        ],
    ])->assertHasErrors(['Not found.']);

    expect($this->request->fresh()->title)->toBe('Tax')
        ->and($this->waiting->fresh()->label)->toBe('Bank statement')
        ->and($other->fresh()->label)->toBe('Other');
});

it('warns once the client link has been opened, and saves only when told to', function (): void {
    $token = str_repeat('a', 43);
    $this->request->update(['token_hash' => hash('sha256', $token)]);
    $this->getJson('/api/v1/portal/'.$token)->assertOk();
    // The portal call signs the owner out of this test.
    $server = SendocsServer::actingAs(withMcpWriteScope($this->owner));
    $change = [
        'requestId' => $this->request->getKey(),
        'title'     => 'Visa',
        'items'     => [['id' => $this->waiting->getKey(), 'label' => 'Pay slip']],
    ];

    $server->tool(UpdateRequestTool::class, $change)
        ->assertHasErrors(['The client link has already been opened. Changing names now can confuse the client, so it is not recommended.']);
    expect($this->request->fresh()->title)->toBe('Tax')
        ->and($this->waiting->fresh()->label)->toBe('Bank statement');

    $server->tool(UpdateRequestTool::class, [...$change, 'evenIfOpened' => true])->assertHasNoErrors();
    expect($this->request->fresh()->title)->toBe('Visa')
        ->and($this->waiting->fresh()->label)->toBe('Pay slip');
});

it('never renames an item that has a file', function (): void {
    uploadMcpDocument($this->request, 'Passport');
    $uploaded = $this->request->items()->where('label', 'Passport')->sole();

    $this->server->tool(UpdateRequestTool::class, [
        'requestId'    => $this->request->getKey(),
        'title'        => 'Visa',
        'items'        => [['id' => $uploaded->getKey(), 'label' => 'Licence']],
        'evenIfOpened' => true,
    ])->assertHasErrors(['"Passport" already has a file, so it cannot be renamed.']);

    expect($this->request->fresh()->title)->toBe('Tax')
        ->and($uploaded->fresh()->label)->toBe('Passport');
});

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

it('refuses more items than a request can have', function (): void {
    $items = array_map(fn (): array => ['id' => (string) Str::uuid7(), 'label' => 'Pay slip'], range(1, 21));

    $this->server->tool(UpdateRequestTool::class, ['requestId' => $this->request->getKey(), 'items' => $items])
        ->assertHasErrors(['must not have more than 20 items']);
});
