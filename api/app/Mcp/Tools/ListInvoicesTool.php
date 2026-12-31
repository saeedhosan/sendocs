<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\Billing\Actions\ListInvoices;
use App\Exceptions\ApiException;
use App\Models\User;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('account_list_invoices')]
#[Description("List the signed-in owner's latest paid invoices, newest first: number, date, and amount. The invoice files are in the billing page of the Sendocs web app.")]
#[IsReadOnly]
class ListInvoicesTool extends AccountTool
{
    /**
     * Handle the tool request.
     */
    public function handle(Request $request, ListInvoices $invoices): Response|ResponseFactory
    {
        /** @var User $owner */
        $owner = $request->user();

        try {
            return Response::structured(['invoices' => $invoices->handle($owner)]);
        } catch (ApiException $apiException) {
            return Response::error($apiException->getMessage());
        }
    }
}
