<?php

declare(strict_types=1);

use App\Contact\Controllers\ContactController;
use Illuminate\Support\Facades\Route;

Route::post('contact', [ContactController::class, 'store'])
    ->middleware('throttle:contact')
    ->name('contact.store');
