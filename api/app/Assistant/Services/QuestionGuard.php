<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use App\Exceptions\ApiException;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * Enforces the owner, readiness, and question quota rules before
 * the gateway is allowed to contact the AI service.
 */
final readonly class QuestionGuard
{
    public function __construct(private QuestionQuota $quota) {}

    /**
     * Authorize one question and return its owner-scoped request.
     *
     * @throws ApiException
     */
    public function authorize(User $owner, string $requestId): DocumentRequest
    {
        $documentRequest = DocumentRequest::query()
            ->where('owner_id', $owner->getKey())
            ->whereKey($requestId)
            ->first();

        if (! $documentRequest instanceof DocumentRequest) {
            throw new ApiException('not_found', 'Not found.', 404);
        }

        // An ingestion row exists only after explicit per-document opt-in.
        // Requiring ready here prevents unenabled documents from reaching AI search.
        $hasReadyDocument = DB::table('document_ingestions')
            ->join('documents', 'documents.id', '=', 'document_ingestions.document_id')
            ->join('request_items', 'request_items.id', '=', 'documents.request_item_id')
            ->where('request_items.request_id', $documentRequest->getKey())
            ->where('document_ingestions.status', 'ready')
            ->exists();

        if (! $hasReadyDocument) {
            throw new ApiException(
                'qa_not_ready',
                'No uploaded files are ready for questions yet.',
                409,
            );
        }

        // Fails early; `QuestionQuota::reserve` makes the binding check.
        $this->quota->ensureAvailable($owner);

        return $documentRequest;
    }
}
