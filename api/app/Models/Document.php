<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Contracts\Database\Eloquent\Builder as BuilderContract;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Scope;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Support\Carbon;

/**
 * @property Carbon $uploaded_at
 * @property-read DocumentIngestion|null $ingestion
 */
#[Fillable(['request_item_id', 'storage_key', 'original_name', 'mime_type', 'size_bytes', 'sha256', 'uploaded_at'])]
class Document extends Model
{
    use HasUuids;

    public $timestamps = false;

    /** @return BelongsTo<RequestItem, $this> */
    public function requestItem(): BelongsTo
    {
        return $this->belongsTo(RequestItem::class, 'request_item_id');
    }

    /** @return HasOne<DocumentIngestion, $this> */
    public function ingestion(): HasOne
    {
        return $this->hasOne(DocumentIngestion::class, 'document_id');
    }

    /**
     * Only files uploaded to this owner's requests.
     *
     * @param  Builder<self>  $query
     */
    #[Scope]
    protected function ownedBy(Builder $query, User $owner): void
    {
        $query->whereHas('requestItem.request', fn (BuilderContract $request): BuilderContract => $request->where('owner_id', $owner->getKey()));
    }

    protected function casts(): array
    {
        return [
            'size_bytes'  => 'integer',
            'uploaded_at' => 'datetime',
        ];
    }
}
