<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * Ask AI state for one document. The row is the explicit opt-in, so a document
 * without one is not enabled for Ask AI.
 *
 * @property string $document_id
 * @property string $status
 */
class DocumentIngestion extends Model
{
    public $incrementing = false;

    public $timestamps = false;

    protected $primaryKey = 'document_id';

    protected $keyType = 'string';
}
