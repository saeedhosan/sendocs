<?php

declare(strict_types=1);

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Console\Seeds\WithoutModelEvents;
use Illuminate\Database\Seeder;

class UserSeeder extends Seeder
{
    use WithoutModelEvents;

    /** The shared demo login published in the README. */
    public const string DEMO_EMAIL = 'alex@example.com';

    /**
     * Seed the demo user, already verified: example.com receives no email.
     */
    public function run(): void
    {
        User::query()->forceCreate([
            'name'              => 'Alex Nouri',
            'email'             => self::DEMO_EMAIL,
            'password'          => 'alex7890',
            'email_verified_at' => now(),
        ]);
    }
}
