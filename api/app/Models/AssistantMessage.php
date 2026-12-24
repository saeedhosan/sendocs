<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * One Ask AI question about a document, with its answer. The ids are
 * time-ordered, so they also give the order of the conversation.
 *
 * @property string $id
 * @property string $question
 * @property string $answer Empty when nothing was answered or explained.
 * @property list<array{n: int, page: int|null}> $citations
 * @property string $status `answered`, `not_found`, or `incomplete`.
 * @property Carbon $created_at
 * @property-read Document $document
 */
#[Fillable(['document_id', 'question', 'answer', 'citations', 'status', 'created_at'])]
class AssistantMessage extends Model
{
    use HasUuids;

    public $timestamps = false;

    /** @return BelongsTo<Document, $this> */
    public function document(): BelongsTo
    {
        return $this->belongsTo(Document::class);
    }

    protected function casts(): array
    {
        return [
            'question'   => 'encrypted',
            'answer'     => 'encrypted',
            'citations'  => 'array',
            'created_at' => 'datetime',
        ];
    }
}
