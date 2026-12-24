<?php

declare(strict_types=1);

namespace App\Assistant\Resources;

use App\Models\AssistantMessage;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class AssistantMessageResource extends JsonResource
{
    /** @return array<string, mixed> */
    public function toArray(Request $request): array
    {
        /** @var AssistantMessage $message */
        $message  = $this->resource;
        $document = $message->document;
        $item     = $document->requestItem;

        return [
            'id'        => $message->id,
            'question'  => $message->question,
            'answer'    => $message->answer,
            'status'    => $message->status,
            'citations' => array_map(static fn (array $citation): array => [
                'n'            => $citation['n'],
                'itemId'       => $document->request_item_id,
                'itemLabel'    => $item?->label,
                'originalName' => $document->original_name,
                'page'         => $citation['page'],
            ], $message->citations),
            'createdAt' => $message->created_at->toIso8601String(),
        ];
    }
}
