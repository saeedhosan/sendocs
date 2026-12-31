<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\Billing\Plan;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tool;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('system_get_about')]
#[Description('What Sendocs is, how it works, the limits of each plan, and links to its web pages.')]
#[IsReadOnly]
class GetAboutTool extends Tool
{
    /**
     * Handle the tool request.
     */
    public function handle(): ResponseFactory
    {
        $web = (string) config('app.web_url');

        return Response::structured([
            'about'      => 'Sendocs collects documents from clients. The owner creates a request that lists the files they need and shares its private link. The client uploads one file per item without an account, and the owner follows the progress and downloads the files.',
            'planLimits' => collect(Plan::cases())
                ->mapWithKeys(fn (Plan $plan): array => [$plan->value => array_map(fn (string $limit): string => ltrim($limit, '- '), $plan->limitSummary())])
                ->all(),
            'links' => [
                'website' => $web,
                'terms'   => $web.'/terms',
                'privacy' => $web.'/privacy',
                'contact' => $web.'/contact',
            ],
        ]);
    }
}
