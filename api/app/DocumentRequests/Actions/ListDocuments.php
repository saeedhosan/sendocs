<?php

declare(strict_types=1);

namespace App\DocumentRequests\Actions;

use App\DocumentRequests\Services\PageCursor;
use App\Models\Document;
use App\Models\User;
use Illuminate\Pagination\CursorPaginator;

final readonly class ListDocuments
{
    /**
     * The files uploaded to the owner's requests, newest first.
     *
     * @return CursorPaginator<int, Document>
     */
    public function handle(User $owner, int $limit, ?string $cursor): CursorPaginator
    {
        PageCursor::check($cursor, 'uploaded_at');

        return Document::query()
            ->ownedBy($owner)
            ->with('requestItem.request')
            ->orderByDesc('uploaded_at')
            ->orderByDesc('id')
            ->cursorPaginate($limit, ['*'], 'cursor', $cursor);
    }
}
