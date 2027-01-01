<?php

declare(strict_types=1);

namespace App\Auth\Services;

use App\Auth\Notifications\AccountDeletedNotification;
use App\Auth\Notifications\ConfirmAccountDeletionNotification;
use App\Auth\Notifications\CreatePasswordNotification;
use App\Auth\Notifications\GoogleConnectedNotification;
use App\Auth\Notifications\PasswordChangedNotification;
use App\Auth\Notifications\PasswordCreatedNotification;
use App\Auth\Notifications\ResetPasswordNotification;
use App\Auth\Notifications\VerifyEmailNotification;
use App\Auth\Notifications\WelcomeNotification;
use App\Models\User;
use Illuminate\Support\Facades\Notification;

/**
 * Queue the owner account emails.
 *
 * Every send is queued, so a provider outage never fails or delays the request
 * that triggered it, and the token is always stored before dispatch, so a lost
 * job is recoverable by asking for another link.
 */
final class AuthMailer
{
    /**
     * Send the welcome email for a new account.
     *
     * The raw verification token is passed for an address that still has to be
     * verified, so the owner gets one email instead of two.
     */
    public function sendWelcome(User $user, ?string $verificationToken = null): void
    {
        Notification::route('mail', $user->email)
            ->notify(new WelcomeNotification($verificationToken));
    }

    /**
     * Send a new verification link to an owner who asked for one.
     *
     * The raw token comes from the caller because only its hash is stored, so
     * this is the one chance to put it in an email.
     */
    public function sendVerification(User $user, string $token): void
    {
        Notification::route('mail', $user->email)
            ->notify(new VerifyEmailNotification($token));
    }

    /**
     * Send the link for choosing a new password, worded as creating one when
     * the owner has none yet.
     *
     * The raw token comes from the caller for the same reason as the
     * verification link: only its hash is stored.
     */
    public function sendPasswordReset(User $user, string $token): void
    {
        Notification::route('mail', $user->email)
            ->notify($user->password === null
                ? new CreatePasswordNotification($token)
                : new ResetPasswordNotification($token));
    }

    /**
     * Tell an owner that their password was changed or reset.
     */
    public function sendPasswordChanged(User $user): void
    {
        Notification::route('mail', $user->email)
            ->notify(new PasswordChangedNotification);
    }

    /**
     * Tell an owner who had no password that one was created.
     */
    public function sendPasswordCreated(User $user): void
    {
        Notification::route('mail', $user->email)
            ->notify(new PasswordCreatedNotification);
    }

    /**
     * Tell an owner that Google sign-in was connected to their account.
     */
    public function sendGoogleConnected(User $user): void
    {
        Notification::route('mail', $user->email)
            ->notify(new GoogleConnectedNotification);
    }

    /**
     * Send the link that confirms deleting an account.
     */
    public function sendDeletionLink(User $user, string $token): void
    {
        Notification::route('mail', $user->email)
            ->notify(new ConfirmAccountDeletionNotification($token));
    }

    /**
     * Confirm an account deletion.
     *
     * The address is passed on its own because the user row is already gone.
     */
    public function sendAccountDeleted(string $email): void
    {
        Notification::route('mail', $email)
            ->notify(new AccountDeletedNotification);
    }
}
