<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use App\Models\Document;
use Illuminate\Support\Facades\Storage;

final class AiDocumentDownloadUrl
{
    private const int TTL_MINUTES = 5;

    public function for(Document $document): string
    {
        // The AI service runs inside the private network and must receive a URL
        // signed against the internal storage endpoint, never the browser host.
        $disk = config('filesystems.default') === 's3'
            ? Storage::disk('s3')
            : Storage::disk();

        return $disk->temporaryUrl(
            $document->storage_key,
            now()->addMinutes(self::TTL_MINUTES),
            [
                'ResponseContentDisposition' => 'attachment; filename="'.addcslashes($document->original_name, '\\\"').'"',
                'ResponseContentType'        => $document->mime_type,
            ],
        );
    }
}
