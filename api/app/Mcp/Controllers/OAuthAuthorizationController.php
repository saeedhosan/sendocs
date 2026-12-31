<?php

declare(strict_types=1);

namespace App\Mcp\Controllers;

use App\Exceptions\ApiException;
use App\Mcp\Tools\AccountTool;
use App\Mcp\Tools\GetFileTool;
use App\Mcp\Tools\WriteTool;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Laravel\Passport\Bridge\User as OAuthUser;
use League\OAuth2\Server\AuthorizationServer;
use League\OAuth2\Server\Entities\ScopeEntityInterface;
use League\OAuth2\Server\Exception\OAuthServerException;
use League\OAuth2\Server\RequestTypes\AuthorizationRequestInterface;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;

/**
 * Let a signed-in owner approve or deny an AI app.
 *
 * The approval page is part of the web app, so it uses the owner cookie and
 * CSRF token like every other owner screen. Nothing is kept between the two
 * calls: both receive the OAuth parameters in the query and validate them.
 */
final readonly class OAuthAuthorizationController
{
    /**
     * Create a new class instance.
     */
    public function __construct(private AuthorizationServer $server) {}

    /**
     * Send the browser from the OAuth endpoint to the approval page.
     */
    public function redirect(Request $request): RedirectResponse
    {
        return redirect()->away(config('app.web_url').'/connect-app?'.$request->getQueryString());
    }

    /**
     * Describe the app that is asking for access.
     */
    public function show(ServerRequestInterface $oauthRequest): JsonResponse
    {
        $authorization = $this->validated($oauthRequest);
        $scopes        = array_map(fn (ScopeEntityInterface $scope): string => $scope->getIdentifier(), $authorization->getScopes());

        return response()->json([
            'appName'        => $authorization->getClient()->getName(),
            'redirectUri'    => $authorization->getRedirectUri(),
            'canWrite'       => in_array(WriteTool::SCOPE, $scopes, true),
            'canReadFiles'   => in_array(GetFileTool::SCOPE, $scopes, true),
            'canViewAccount' => in_array(AccountTool::SCOPE, $scopes, true),
        ]);
    }

    /**
     * Record the owner's answer, and return where to send the browser next.
     */
    public function store(Request $request, ServerRequestInterface $oauthRequest, ResponseInterface $response): JsonResponse
    {
        $input = $request->validate(['approved' => ['required', 'boolean']]);

        $authorization = $this->validated($oauthRequest);
        $authorization->setUser(new OAuthUser($request->user()->getKey()));
        $authorization->setAuthorizationApproved((bool) $input['approved']);

        try {
            $response = $this->server->completeAuthorizationRequest($authorization, $response);
        } catch (OAuthServerException $oAuthServerException) {
            // A denial is thrown, and carries the redirect that reports it.
            $response = $oAuthServerException->generateHttpResponse($response);
        }

        return response()->json(['redirectUrl' => $response->getHeaderLine('Location')]);
    }

    /**
     * The authorization request, if the app, redirect URI, scope, and PKCE
     * challenge are all valid.
     */
    private function validated(ServerRequestInterface $oauthRequest): AuthorizationRequestInterface
    {
        $query = $oauthRequest->getQueryParams();

        try {
            // The server metadata offers only S256, but the library also allows "plain".
            if (($query['code_challenge_method'] ?? null) !== 'S256' || ! isset($query['redirect_uri'])) {
                throw OAuthServerException::invalidRequest('code_challenge_method');
            }

            return $this->server->validateAuthorizationRequest($oauthRequest);
        } catch (OAuthServerException $oAuthServerException) {
            throw new ApiException(
                'invalid_authorization_request',
                'This connection request is not valid. Start again from the app you want to connect.',
                400,
                previous: $oAuthServerException,
            );
        }
    }
}
