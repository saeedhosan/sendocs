<?php

declare(strict_types=1);

use App\Models\User;
use Database\Factories\DocumentRequestFactory;

beforeEach(function (): void {
    enableMcp();
    $this->owner = User::factory()->create();
    $this->token = mcpTokenFor($this->owner);
});

it('offers only read-only tools', function (): void {
    $tools = postMcp('tools/list', token: $this->token)->assertOk()->json('result.tools');

    expect(array_column($tools, 'name'))->toBe(['requests_list', 'requests_get'])
        ->and(array_column(array_column($tools, 'annotations'), 'readOnlyHint'))->toBe([true, true]);
});

it('takes the owner from the token, not from the arguments', function (): void {
    $foreign = DocumentRequestFactory::new()->create();
    $own     = DocumentRequestFactory::new()->for($this->owner, 'owner')->create();

    $data = postMcp('tools/call', [
        'name'      => 'requests_list',
        'arguments' => ['owner_id' => $foreign->owner_id, 'userId' => $foreign->owner_id],
    ], $this->token)->assertOk()->json('result.structuredContent.data');

    expect(array_column($data, 'id'))->toBe([$own->getKey()]);
});
