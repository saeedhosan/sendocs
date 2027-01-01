<?php

declare(strict_types=1);

use App\Models\DocumentRequest;
use App\Models\User;
use Database\Factories\DocumentRequestFactory;

beforeEach(function (): void {
    enableMcp();
    $this->owner = User::factory()->create();
    $this->token = mcpTokenFor($this->owner);
});

it('offers only read-only tools without the write scope', function (): void {
    $tools = postMcp('tools/list', token: $this->token)->assertOk()->json('result.tools');

    expect(array_column($tools, 'name'))->toBe(['requests_list', 'requests_get', 'documents_list_files', 'system_get_about', 'system_search_help', 'system_get_contact'])
        ->and(array_column(array_column($tools, 'annotations'), 'readOnlyHint'))->toBe([true, true, true, true, true, true]);
});

it('labels the tools that change data, so AI apps can ask first', function (): void {
    $tools = postMcp('tools/list', token: mcpTokenFor($this->owner, ['mcp:use', 'mcp:write', 'mcp:files', 'mcp:account']))->assertOk()->json('result.tools');
    $hints = array_map(
        fn (array $tool): array => [$tool['annotations']['readOnlyHint'], $tool['annotations']['destructiveHint'] ?? null],
        array_column($tools, null, 'name'),
    );

    expect($hints)->toBe([
        'requests_list'         => [true, null],
        'requests_get'          => [true, null],
        'requests_create'       => [false, false],
        'requests_update'       => [false, true],
        'requests_revoke'       => [false, true],
        'requests_delete'       => [false, true],
        'documents_list_files'  => [true, null],
        'documents_get_file'    => [true, false],
        'documents_delete_file' => [false, true],
        'account_get_profile'   => [true, null],
        'account_get_billing'   => [true, null],
        'account_get_usage'     => [true, null],
        'account_list_invoices' => [true, null],
        'system_get_about'      => [true, null],
        'system_search_help'    => [true, null],
        'system_get_contact'    => [true, null],
        'system_send_message'   => [false, false],
    ]);
});

it('refuses to change data without the write scope', function (string $tool): void {
    $request   = DocumentRequestFactory::new()->for($this->owner, 'owner')->create();
    $arguments = ['requestId' => $request->getKey(), 'title' => 'Tax', 'items' => [['label' => 'Passport']]];

    postMcp('tools/call', ['name' => $tool, 'arguments' => $arguments], $this->token)
        ->assertJsonPath('error.message', "Tool [{$tool}] not found.");

    expect(DocumentRequest::query()->pluck('id')->all())->toBe([$request->getKey()]);
})->with(['requests_create', 'requests_update', 'requests_revoke', 'requests_delete', 'documents_delete_file', 'system_send_message']);

it('takes the owner from the token, not from the arguments', function (): void {
    $foreign = DocumentRequestFactory::new()->create();
    $own     = DocumentRequestFactory::new()->for($this->owner, 'owner')->create();

    $data = postMcp('tools/call', [
        'name'      => 'requests_list',
        'arguments' => ['owner_id' => $foreign->owner_id, 'userId' => $foreign->owner_id],
    ], $this->token)->assertOk()->json('result.structuredContent.data');

    expect(array_column($data, 'id'))->toBe([$own->getKey()]);
});
