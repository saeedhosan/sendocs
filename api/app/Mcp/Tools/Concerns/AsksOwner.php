<?php

declare(strict_types=1);

namespace App\Mcp\Tools\Concerns;

use Laravel\Mcp\Request;

trait AsksOwner
{
    /**
     * Whether the app said, on this call, that it can show a form. An app that names
     * no kind of question supports forms.
     */
    private function canShowForm(Request $request): bool
    {
        return $request->clientSupports('elicitation.form')
            || ($request->clientSupports('elicitation') && ! $request->clientSupports('elicitation.url'));
    }
}
