<?php

declare(strict_types=1);

namespace App\Mcp\Tools\Concerns;

use App\DocumentRequests\Resources\RequestDetailResource;
use App\Models\DocumentRequest;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;

trait DescribesRequest
{
    /**
     * The request with its items, without download links.
     */
    private function describe(DocumentRequest $documentRequest): ResponseFactory
    {
        $detail = RequestDetailResource::make($documentRequest)->resolve();

        // A signed download link would hand the file itself to the AI app.
        data_forget($detail, 'items.*.document.downloadUrl');

        return Response::structured($detail);
    }
}
