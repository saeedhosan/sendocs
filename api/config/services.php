<?php

declare(strict_types=1);

return [

    /*
    |--------------------------------------------------------------------------
    | Third Party Services
    |--------------------------------------------------------------------------
    |
    | This file is for storing the credentials for third party services such
    | as Resend, Postmark, AWS, and more. This file provides the de facto
    | location for this type of information, allowing packages to have
    | a conventional file to locate the various service credentials.
    |
    */

    'postmark' => [
        'key' => env('POSTMARK_API_KEY'),
    ],

    'resend' => [
        'key' => env('RESEND_API_KEY'),
    ],

    'ses' => [
        'key'    => env('AWS_ACCESS_KEY_ID'),
        'secret' => env('AWS_SECRET_ACCESS_KEY'),
        'region' => env('AWS_DEFAULT_REGION', 'us-east-1'),
    ],

    'slack' => [
        'notifications' => [
            'bot_user_oauth_token' => env('SLACK_BOT_USER_OAUTH_TOKEN'),
            'channel'              => env('SLACK_BOT_USER_DEFAULT_CHANNEL'),
        ],
    ],

    'google' => [
        'client_id'              => env('GOOGLE_CLIENT_ID'),
        'client_secret'          => env('GOOGLE_CLIENT_SECRET'),
        'redirect_uri'           => env('GOOGLE_REDIRECT_URI'),
        'state_lifetime_minutes' => 10,
    ],

    'ai' => [
        'url'   => env('AI_SERVICE_URL'),
        'token' => env('AI_SERVICE_TOKEN'),

        // Local testing only: skips the monthly question quota. Ignored
        // unless APP_ENV is "local".
        'sandbox' => (bool) env('AI_SANDBOX', false),

        // Lets the AI service call the read-only document tools (docs/ai.md).
        // Off, every tool call is refused.
        'document_tools' => (bool) env('AI_DOCUMENT_TOOLS', false),
    ],

];
