<?php

declare(strict_types=1);

namespace App\Mcp\Services;

use App\Models\User;
use Illuminate\Contracts\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Laravel\Passport\AuthCode;
use Laravel\Passport\RefreshToken;
use Laravel\Passport\Token;

/**
 * The AI apps an owner has given access to over MCP.
 */
final readonly class ConnectedApps
{
    public function __construct(private FilePermissions $permissions) {}

    /**
     * The newest token of each app that can still renew its access.
     *
     * @return Collection<int, Token>
     */
    public function for(User $owner): Collection
    {
        return Token::query()
            ->where('user_id', $owner->getKey())
            ->where('revoked', false)
            ->whereHas('refreshToken', fn (Builder $query): Builder => $query
                ->where('revoked', false)
                ->where('expires_at', '>', now()))
            ->with('client')
            ->latest()
            ->get()
            ->unique('client_id')
            ->values();
    }

    /**
     * End the access of one app, and forget the files it was allowed to read.
     */
    public function disconnect(User $owner, string $appId): void
    {
        $issued = fn (Builder $query): Builder => $query
            ->where('user_id', $owner->getKey())
            ->where('client_id', $appId);

        DB::transaction(function () use ($issued, $owner, $appId): void {
            $this->permissions->forget($owner, $appId);

            AuthCode::query()->where($issued)->update(['revoked' => true]);
            RefreshToken::query()
                ->whereIn('access_token_id', Token::query()->select('id')->where($issued))
                ->update(['revoked' => true]);
            Token::query()->where($issued)->update(['revoked' => true]);
        });
    }
}
