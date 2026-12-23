<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use Illuminate\Support\Collection;

final class CitationMapper
{
    /**
     * Map an AI citation to public request-item details. Unknown documents
     * are dropped rather than trusting identifiers or labels from the service.
     *
     * @param  array<string, mixed>  $citation
     * @param  Collection<array-key, object>  $documents
     * @return array{n: int, itemId: string, itemLabel: string, originalName: string, page: int|null}|null
     */
    public function map(array $citation, Collection $documents): ?array
    {
        $number     = $citation['n']          ?? null;
        $documentId = $citation['documentId'] ?? null;
        $page       = $citation['page']       ?? null;

        if (is_int($number) === false || $number < 1 || is_string($documentId) === false) {
            return null;
        }

        if ($page !== null && (is_int($page) === false || $page < 1)) {
            return null;
        }

        $document = $documents->get($documentId);

        if ($document === null) {
            return null;
        }

        return [
            'n'            => $number,
            'itemId'       => (string) $document->item_id,
            'itemLabel'    => (string) $document->item_label,
            'originalName' => (string) $document->original_name,
            'page'         => $page,
        ];
    }
}
