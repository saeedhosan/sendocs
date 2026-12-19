<?php

declare(strict_types=1);

namespace App\Contact;

/**
 * What a contact message is about, so the inbox can sort it at a glance.
 */
enum ContactTopic: string
{
    case Support = 'support';
    case Billing = 'billing';
    case Sales   = 'sales';
    case Privacy = 'privacy';
    case Other   = 'other';

    /**
     * The human label used in email subjects and bodies.
     */
    public function label(): string
    {
        return match ($this) {
            self::Support => 'Support',
            self::Billing => 'Billing',
            self::Sales   => 'Sales',
            self::Privacy => 'Privacy',
            self::Other   => 'Other',
        };
    }
}
