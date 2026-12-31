<?php

declare(strict_types=1);

namespace App\DocumentRequests\Services;

use App\Exceptions\ApiException;
use Illuminate\Pagination\Cursor;
use Illuminate\Support\Str;

final class PageCursor
{
    /**
     * Refuse a cursor that was not made for a list in the order of $dateColumn, then id.
     */
    public static function check(?string $cursor, string $dateColumn): void
    {
        if ($cursor === null) {
            return;
        }

        $parameters = Cursor::fromEncoded($cursor)?->toArray() ?? [];

        if (
            ! is_string($parameters[$dateColumn] ?? null)
            || strtotime($parameters[$dateColumn]) === false
            || ! Str::isUuid($parameters['id'] ?? null)
            || ! is_bool($parameters['_pointsToNextItems'] ?? null)
        ) {
            throw new ApiException(
                'validation_failed',
                'Check the highlighted fields.',
                422,
                ['cursor' => 'The cursor is invalid.'],
            );
        }
    }
}
