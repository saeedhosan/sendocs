<?php

declare(strict_types=1);

namespace App\Billing\Services;

use App\Models\User;
use Illuminate\Support\Facades\DB;

final readonly class StorageUsage
{
    /**
     * Bytes counted against the owner's storage limit: stored documents plus
     * objects still pending deletion until cleanup succeeds.
     */
    public function usedBytes(User $owner): int
    {
        $storedBytes = DB::table('documents')
            ->join('request_items', 'request_items.id', '=', 'documents.request_item_id')
            ->join('document_requests', 'document_requests.id', '=', 'request_items.request_id')
            ->where('document_requests.owner_id', $owner->getKey())
            ->sum('documents.size_bytes');

        $pendingBytes = DB::table('storage_deletion_outbox')
            ->where('owner_id', $owner->getKey())
            ->sum('size_bytes');

        return (int) $storedBytes + (int) $pendingBytes;
    }
}
