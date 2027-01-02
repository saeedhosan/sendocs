<?php

declare(strict_types=1);

namespace App\Auth\Controllers;

use App\Auth\Actions\ChangePassword;
use App\Auth\Actions\CompleteGoogleSignIn;
use App\Auth\Actions\DeleteAccount;
use App\Auth\Actions\LoginOwner;
use App\Auth\Actions\RegisterOwner;
use App\Auth\Actions\RequestAccountDeletion;
use App\Auth\Actions\ResetPassword;
use App\Auth\Actions\StartGoogleConnection;
use App\Auth\Actions\VerifyEmail;
use App\Auth\Requests\ChangePasswordRequest;
use App\Auth\Requests\ConnectGoogleRequest;
use App\Auth\Requests\DeleteAccountRequest;
use App\Auth\Requests\ForgotPasswordRequest;
use App\Auth\Requests\GoogleOAuthCallbackRequest;
use App\Auth\Requests\LoginRequest;
use App\Auth\Requests\RegisterRequest;
use App\Auth\Requests\RequestAccountDeletionRequest;
use App\Auth\Requests\ResetPasswordRequest;
use App\Auth\Requests\VerifyEmailRequest;
use App\Auth\Resources\SessionPayloadResource;
use App\Auth\Services\AccountTokenService;
use App\Auth\Services\AuthMailer;
use App\Auth\Services\CsrfTokenService;
use App\Auth\Services\GoogleOAuthService;
use App\Auth\Services\SessionService;
use App\Http\Controllers\Controller;
use App\Models\AccountToken;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

class AuthController extends Controller
{
    private const string GOOGLE_OAUTH_BINDING_COOKIE = 'sendocs_google_oauth_binding';

    private const string GOOGLE_OAUTH_BINDING_COOKIE_PATH = '/api/v1/auth/oauth/google';

    public function register(
        RegisterRequest $request,
        RegisterOwner $register,
        CsrfTokenService $csrf,
    ): JsonResponse {
        $result = $register->handle($request->validated());

        return response()->json(
            SessionPayloadResource::make(['session' => $result['session'], 'csrfToken' => $csrf->derive($result['session']->id)])
                ->resolve($request),
            201,
        );
    }

    public function login(
        LoginRequest $request,
        LoginOwner $login,
        CsrfTokenService $csrf,
    ): JsonResponse {
        $session = $login->handle($request->validated());

        return response()->json(
            SessionPayloadResource::make(['session' => $session, 'csrfToken' => $csrf->derive($session->id)])
                ->resolve($request),
        );
    }

    public function forgotPassword(
        ForgotPasswordRequest $request,
        AccountTokenService $accountTokens,
        AuthMailer $mailer,
    ): JsonResponse {
        $user = User::query()->where('email', $request->validated('email'))->first();

        if ($user !== null) {
            $token = $accountTokens->issue($user, AccountToken::PURPOSE_PASSWORD_RESET);
            DB::afterCommit(fn () => $mailer->sendPasswordReset($user, $token));
        }

        return response()->json([], 202);
    }

    public function resetPassword(
        ResetPasswordRequest $request,
        ResetPassword $reset,
        CsrfTokenService $csrf,
    ): JsonResponse {
        $session = $reset->handle($request->validated());

        return response()->json(
            SessionPayloadResource::make(['session' => $session, 'csrfToken' => $csrf->derive($session->id)])
                ->resolve($request),
        );
    }

    public function changePassword(
        ChangePasswordRequest $request,
        ChangePassword $change,
    ): Response {
        $change->handle(
            $request->user(),
            $request->attributes->get('owner_session'),
            $request->validated(),
        );

        return response()->noContent();
    }

    public function logout(Request $request, SessionService $sessions): Response
    {
        $sessions->revoke($request->attributes->get('owner_session'));

        return response()->noContent();
    }

    public function verifyEmail(
        VerifyEmailRequest $request,
        VerifyEmail $verify,
    ): JsonResponse {
        $verifiedAt = $verify->handle($request->validated('token'));

        return response()->json(['emailVerifiedAt' => $verifiedAt->toIso8601String()]);
    }

    public function resendVerification(
        Request $request,
        AccountTokenService $accountTokens,
        AuthMailer $mailer,
    ): JsonResponse {
        $user  = $request->user();
        $token = $accountTokens->issue($user, AccountToken::PURPOSE_EMAIL_VERIFICATION);
        DB::afterCommit(fn () => $mailer->sendVerification($user, $token));

        return response()->json([], 202);
    }

    public function requestDeletion(
        RequestAccountDeletionRequest $request,
        RequestAccountDeletion $requestDeletion,
    ): JsonResponse {
        $requestDeletion->handle($request->user(), $request->validated('confirm'));

        return response()->json([], 202);
    }

    public function destroy(
        DeleteAccountRequest $request,
        DeleteAccount $delete,
    ): Response {
        $delete->handle($request->user(), $request->validated('token'));

        return response()->noContent();
    }

    public function oauthGoogleStart(GoogleOAuthService $google): JsonResponse
    {
        $browserBinding = Str::random(64);

        return $this->googleAuthResponse($google->generateAuthUrl($browserBinding), $browserBinding);
    }

    public function oauthGoogleConnect(
        ConnectGoogleRequest $request,
        StartGoogleConnection $start,
    ): JsonResponse {
        $browserBinding = Str::random(64);

        return $this->googleAuthResponse(
            $start->handle($request->user(), $request->validated('password'), $browserBinding),
            $browserBinding,
        );
    }

    public function resolveSession(
        Request $request,
        CsrfTokenService $csrf,
    ): JsonResponse {
        $session = $request->attributes->get('owner_session');

        return response()->json(
            SessionPayloadResource::make(['session' => $session, 'csrfToken' => $csrf->derive($session->getKey())])
                ->resolve($request),
        );
    }

    public function oauthGoogleCallback(
        GoogleOAuthCallbackRequest $request,
        CompleteGoogleSignIn $signIn,
        SessionService $sessions,
        CsrfTokenService $csrf,
    ): JsonResponse {
        $attributes     = $request->validated();
        $browserBinding = $request->cookie(self::GOOGLE_OAUTH_BINDING_COOKIE);

        $session = $signIn->handle(
            $attributes['code'],
            $attributes['state'],
            is_string($browserBinding) ? $browserBinding : '',
            $sessions->resolveFromRequest($request),
        );

        return response()->json(
            SessionPayloadResource::make([
                'session'   => $session,
                'csrfToken' => $csrf->derive($session->id),
            ])->resolve($request),
        );
    }

    /**
     * Return the Google URL with the cookie that ties the attempt to this browser.
     */
    private function googleAuthResponse(string $authUrl, string $browserBinding): JsonResponse
    {
        return response()->json(['authUrl' => $authUrl])
            ->cookie(
                self::GOOGLE_OAUTH_BINDING_COOKIE,
                $browserBinding,
                (int) config('services.google.state_lifetime_minutes'),
                self::GOOGLE_OAUTH_BINDING_COOKIE_PATH,
                null,
                (bool) config('session.owner_cookie.secure'),
                true,
                false,
                'lax',
            );
    }
}
