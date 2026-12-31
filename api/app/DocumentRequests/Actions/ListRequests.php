<?php

declare(strict_types=1);

namespace App\DocumentRequests\Actions;

use App\DocumentRequests\Services\PageCursor;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Pagination\CursorPaginator;

final readonly class ListRequests
{
    public function handle(User $owner, int $limit, ?string $cursor): CursorPaginator
    {
        PageCursor::check($cursor, 'created_at');

        return DocumentRequest::query()
            ->where('owner_id', $owner->getKey())
            ->with('items.document')
            ->orderByDesc('created_at')
            ->orderByDesc('id')
            ->cursorPaginate($limit, ['*'], 'cursor', $cursor);
    }
}
