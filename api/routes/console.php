<?php

declare(strict_types=1);

use App\Models\DeletedAccount;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Schedule::command('storage:cleanup')->everyMinute()->withoutOverlapping();
Schedule::command('ai:deletions:process')->everyMinute()->withoutOverlapping();
Schedule::command('ai:ingestions:retry')->everyMinute()->withoutOverlapping();
Schedule::command('ai:ingestions:reconcile')->hourly()->withoutOverlapping();
Schedule::command('ai:index:migrate')->everyMinute()->withoutOverlapping();
Schedule::command('passport:purge')->daily()->withoutOverlapping();
Schedule::command('model:prune', ['--model' => [DeletedAccount::class]])->daily()->withoutOverlapping();
Schedule::command('demo:reset')->dailyAt('03:00')->withoutOverlapping();

Artisan::command('inspire', function (): void {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');
