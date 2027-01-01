<?php

declare(strict_types=1);

namespace App\Auth\Resources;

use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Carbon;

/**
 * The owner as the API exposes it. The password hash is never included.
 *
 * @mixin User
 */
class UserResource extends JsonResource
{
    public function __construct(mixed $resource, private readonly ?string $pictureUrl = null)
    {
        parent::__construct($resource);
    }

    /**
     * Transform the resource into an array.
     *
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        /** @var User $user */
        $user = $this->resource;

        $emailVerifiedAt = $user->getRawOriginal('email_verified_at');

        return [
            'id'              => $user->id,
            'name'            => $user->name,
            'email'           => $user->email,
            'pictureUrl'      => $this->pictureUrl,
            'hasPassword'     => $user->password !== null,
            'emailVerifiedAt' => is_string($emailVerifiedAt)
                ? Carbon::parse($emailVerifiedAt)->toIso8601String()
                : null,
        ];
    }
}
