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
     * Seed the demo user.
     */
    public function run(): void
    {
        User::query()->create([
            'name'     => 'Alex Nouri',
            'email'    => self::DEMO_EMAIL,
            'password' => 'alex7890',
        ]);
    }
}
