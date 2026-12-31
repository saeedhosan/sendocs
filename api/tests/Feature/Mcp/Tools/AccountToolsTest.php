<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\Mcp\Servers\SendocsServer;
use App\Mcp\Tools\GetBillingTool;
use App\Mcp\Tools\GetProfileTool;
use App\Mcp\Tools\GetUsageTool;
use App\Models\User;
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

it('hides the account from an app without the account scope', function (string $tool): void {
    enableMcp();

    postMcp('tools/call', ['name' => $tool, 'arguments' => []], mcpTokenFor($this->owner, ['mcp:use', 'mcp:write', 'mcp:files']))
        ->assertJsonPath('error.message', "Tool [{$tool}] not found.");
})->with(['account_get_profile', 'account_get_billing', 'account_get_usage']);
