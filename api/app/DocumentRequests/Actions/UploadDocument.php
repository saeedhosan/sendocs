<?php

declare(strict_types=1);

namespace App\DocumentRequests\Actions;

use App\DocumentRequests\Services\DocumentTypeDetector;
use App\Exceptions\ApiException;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\RequestItem;
use App\Models\User;
use App\Storage\StorageDeletionOutbox;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;

final readonly class UploadDocument
{
    private const int MAX_FILE_SIZE = 25 * 1024 * 1024;

    private const int FREE_STORAGE_LIMIT = 250 * 1024 * 1024;

    public function __construct(
        private DocumentTypeDetector $typeDetector,
        private StorageDeletionOutbox $storageDeletionOutbox,
    ) {}

    public function handle(DocumentRequest $portalRequest, string $itemId, ?UploadedFile $file): void
    {
        $storageKey = $portalRequest->getKey().'/'.Str::random(64);
        $stored     = null;
        $size       = 0;

        try {
            DB::transaction(function () use ($portalRequest, $itemId, $file, $storageKey, &$stored, &$size): void {
                // Lock the owner before reading request items or validating the
                // upload. Account deletion takes the same lock, so a link that
                // was resolved just before deletion either completes first or
                // receives the generic invalid-link 410.
                $owner = User::query()
                    ->whereKey($portalRequest->owner_id)
                    ->lockForUpdate()
                    ->first();

                if ($owner === null) {
                    throw new ApiException(
                        'invalid_link',
                        'This link is no longer valid.',
                        410,
                    );
                }

                $item = RequestItem::query()
                    ->where('request_id', $portalRequest->getKey())
                    ->whereKey($itemId)
                    ->first();

                if ($item === null) {
                    throw new ApiException('not_found', 'Not found.', 404);
                }

                if ($file instanceof UploadedFile && in_array($file->getError(), [
                    UPLOAD_ERR_INI_SIZE,
                    UPLOAD_ERR_FORM_SIZE,
                ], true)) {
                    throw new ApiException(
                        'file_too_large',
                        'The file is larger than 25 MB.',
                        413,
                    );
                }

                if (! $file instanceof UploadedFile || ! $file->isValid()) {
                    throw ApiException::validationFailed([
                        'file' => ['A file is required.'],
                    ]);
                }

                $size = $file->getSize();

                if (! is_int($size) || $size > self::MAX_FILE_SIZE) {
                    throw new ApiException(
                        'file_too_large',
                        'The file is larger than 25 MB.',
                        413,
                    );
                }

                if (Document::query()->where('request_item_id', $item->getKey())->exists()) {
                    throw new ApiException(
                        'duplicate_upload',
                        'A file has already been uploaded for this item.',
                        409,
                    );
                }

                $detected = $this->typeDetector->detect($file);

                if ($detected === null) {
                    throw new ApiException(
                        'unsupported_type',
                        'That file type is not accepted.',
                        415,
                    );
                }

                $realPath = $file->getRealPath();

                if (! is_string($realPath)) {
                    throw new RuntimeException('The uploaded file path is unavailable.');
                }

                $sha256 = hash_file('sha256', $realPath);

                if (! is_string($sha256)) {
                    throw new RuntimeException('The document hash could not be calculated.');
                }

                if ($owner->isFreePlan()) {
                    $storedBytes = DB::table('documents')
                        ->join('request_items', 'request_items.id', '=', 'documents.request_item_id')
                        ->join('document_requests', 'document_requests.id', '=', 'request_items.request_id')
                        ->where('document_requests.owner_id', $owner->getKey())
                        ->sum('documents.size_bytes');

                    $pendingBytes = DB::table('storage_deletion_outbox')
                        ->where('owner_id', $owner->getKey())
                        ->sum('size_bytes');

                    if ((int) $storedBytes + (int) $pendingBytes + $size > self::FREE_STORAGE_LIMIT) {
                        throw new ApiException(
                            'storage_limit_exceeded',
                            'The request owner has reached the storage limit.',
                            409,
                        );
                    }
                }

                $document = new Document([
                    'request_item_id' => $item->getKey(),
                    'storage_key'     => $storageKey,
                    'original_name'   => $this->sanitizeOriginalName($file->getClientOriginalName()),
                    'mime_type'       => $detected['mimeType'],
                    'size_bytes'      => $size,
                    'sha256'          => $sha256,
                    'uploaded_at'     => now(),
                ]);

                $document->save();

                // Track the intended key before I/O: a storage adapter can throw
                // after the object was written, and that object still needs cleanup.
                $stored = $storageKey;

                // Keep the owner lock while writing the object and committing
                // metadata so concurrent uploads cannot overspend the quota.
                $storedKey = Storage::putFileAs(
                    $portalRequest->getKey(),
                    $file,
                    basename($storageKey),
                );

                if (! is_string($storedKey) || $storedKey === '') {
                    if (Storage::exists($storageKey)) {
                        $stored = $storageKey;
                    }

                    throw new RuntimeException('The document could not be stored.');
                }

                $stored = $storedKey;
            });
        } catch (ApiException $exception) {
            $this->deleteStoredFile($stored, (string) $portalRequest->owner_id, $size);

            throw $exception;
        } catch (UniqueConstraintViolationException $exception) {
            $this->deleteStoredFile($stored, (string) $portalRequest->owner_id, $size);

            throw new ApiException(
                'duplicate_upload',
                'A file has already been uploaded for this item.',
                409,
                previous: $exception,
            );
        } catch (Throwable $exception) {
            $this->deleteStoredFile($stored, (string) $portalRequest->owner_id, $size);

            throw new ApiException(
                'internal_error',
                'Something went wrong. Try again.',
                500,
                previous: $exception,
            );
        }
    }

    private function sanitizeOriginalName(string $name): string
    {
        // Filenames are untrusted input and later appear in API responses and
        // Content-Disposition metadata. Remove ASCII control characters (including
        // CR/LF) before treating the name as display metadata.
        $name = preg_replace('/[\x00-\x1F\x7F]/', '', $name) ?? '';
        $name = str_replace('\\', '/', $name);
        $name = basename($name);
        $name = trim($name);

        return Str::substr($name === '' ? 'file' : $name, 0, 255);
    }

    private function deleteStoredFile(?string $storageKey, string $ownerId, int $sizeBytes): void
    {
        if ($storageKey === null) {
            return;
        }

        try {
            if (Storage::delete($storageKey)) {
                return;
            }

            if (! Storage::exists($storageKey)) {
                return;
            }
        } catch (Throwable $throwable) {
            report($throwable);
        }

        try {
            $this->storageDeletionOutbox->enqueue([[
                'storage_key' => $storageKey,
                'owner_id'    => $ownerId,
                'size_bytes'  => $sizeBytes,
            ]]);
        } catch (Throwable $throwable) {
            report($throwable);
        }
    }
}
