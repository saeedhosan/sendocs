<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\Mcp\Servers\SendocsServer;
use App\Mcp\Tools\GetBillingTool;
use App\Mcp\Tools\GetProfileTool;
use App\Mcp\Tools\GetUsageTool;
use App\Mcp\Tools\ListInvoicesTool;
use App\Models\User;
use Illuminate\Support\Facades\Exceptions;
use Laravel\Passport\AccessToken;

beforeEach(function (): void {
    $this->owner = User::factory()->create(['name' => 'Ada', 'email' => 'ada@example.com']);
    $this->owner->forceFill(['stripe_id' => 'cus_secret', 'free_requests_used' => 2])->save();
    $this->server = SendocsServer::actingAs(
        $this->owner->withAccessToken(new AccessToken(['oauth_scopes' => ['mcp:use', 'mcp:account']])),
    );
});

it('shows the profile and nothing secret', function (): void {
    $this->server->tool(GetProfileTool::class)
        ->assertName('account_get_profile')
        ->assertStructuredContent([
            'name'          => 'Ada',
            'email'         => 'ada@example.com',
            'emailVerified' => true,
            'createdAt'     => $this->owner->created_at->toIso8601String(),
        ]);
});

it('shows the plan and subscription without Stripe ids', function (): void {
    $this->server->tool(GetBillingTool::class)
        ->assertName('account_get_billing')
        ->assertStructuredContent(['plan' => 'free', 'status' => 'free', 'cancelAtPeriodEnd' => false, 'currentPeriodEnd' => null]);
});

it('shows usage and limits', function (): void {
    $this->server->tool(GetUsageTool::class)
        ->assertName('account_get_usage')
        ->assertStructuredContent(function ($content): void {
            $content->where('plan', 'free')
                ->where('requests.used', 2)
                ->where('requests.limit', Plan::Free->requestQuota())
                ->where('storage.usedBytes', 0)
                ->missing('subscription')
                ->etc();
        });
});

it('lists paid invoices without Stripe ids or links', function (): void {
    $invoice = [
        'object'             => 'invoice',
        'customer'           => 'cus_secret',
        'created'            => 1_767_225_600,
        'currency'           => 'usd',
        'hosted_invoice_url' => 'https://invoice.stripe.com/i/secret',
    ];
    fakeStripe()->on('GET /v1/invoices', ['object' => 'list', 'data' => [
        [...$invoice, 'id' => 'in_1', 'number' => 'SD-0002', 'status' => 'paid', 'amount_paid' => 1900],
        [...$invoice, 'id' => 'in_2', 'number' => 'SD-0001', 'status' => 'open', 'amount_paid' => 0],
    ]]);

    $this->server->tool(ListInvoicesTool::class)
        ->assertName('account_list_invoices')
        ->assertStructuredContent(['invoices' => [
            ['number' => 'SD-0002', 'date' => '2026-01-01T00:00:00+00:00', 'amountPaid' => '$19.00', 'currency' => 'USD'],
        ]]);

    expect(fakeStripe()->sent('GET /v1/invoices')[0]['customer'])->toBe('cus_secret');
});

it('lists no invoices, and does not call Stripe, for an owner who never paid', function (): void {
    $this->owner->forceFill(['stripe_id' => null])->save();

    $this->server->tool(ListInvoicesTool::class)->assertStructuredContent(['invoices' => []]);

    expect(fakeStripe()->wasCalled())->toBeFalse();
});

it('keeps Stripe error details out of the answer', function (): void {
    Exceptions::fake();
    fakeStripe()->failOn('GET /v1/invoices');

    $this->server->tool(ListInvoicesTool::class)
        ->assertHasErrors(['We could not reach our payment provider.'])
        ->assertDontSee('cus_secret123');
});

it('hides the account from an app without the account scope', function (string $tool): void {
    enableMcp();

    postMcp('tools/call', ['name' => $tool, 'arguments' => []], mcpTokenFor($this->owner, ['mcp:use', 'mcp:write', 'mcp:files']))
        ->assertJsonPath('error.message', "Tool [{$tool}] not found.");
})->with(['account_get_profile', 'account_get_billing', 'account_get_usage', 'account_list_invoices']);
