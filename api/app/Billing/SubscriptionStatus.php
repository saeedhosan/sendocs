<?php

declare(strict_types=1);

namespace App\Billing;

enum SubscriptionStatus: string
{
    case Free      = 'free';
    case Active    = 'active';
    case PastDue   = 'past_due';
    case Canceling = 'canceling';
    case Disputed  = 'disputed';
}
