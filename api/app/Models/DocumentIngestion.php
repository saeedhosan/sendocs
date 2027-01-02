<?php

declare(strict_types=1);

namespace App\Models;

use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Model;

/**
 * Ask AI state for one document. The row is the explicit opt-in, so a document
 * without one is not enabled for Ask AI.
 *
 * @property string $document_id
 * @property string $status
 * @property string|null $error_code
 * @property CarbonImmutable $updated_at
 */
class DocumentIngestion extends Model
{
    public $incrementing = false;

    public $timestamps = false;

    protected $primaryKey = 'document_id';

    protected $keyType = 'string';

    /**
     * Whether an attempt failed and the file is being tried again. The reason
     * stays on the server. `ingest_running` only waits for an earlier call.
     */
    public function isRetrying(): bool
    {
        return in_array($this->status, ['pending', 'processing'], true)
            && $this->error_code !== null
            && $this->error_code !== 'ingest_running';
    }

    /** @return array<string, string> */
    protected function casts(): array
    {
        return ['updated_at' => 'immutable_datetime'];
    }
}
