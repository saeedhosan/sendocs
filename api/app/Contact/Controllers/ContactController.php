<?php

declare(strict_types=1);

namespace App\Contact\Controllers;

use App\Contact\ContactTopic;
use App\Contact\Requests\ContactMessageRequest;
use App\Contact\Services\ContactMailer;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;

class ContactController extends Controller
{
    /**
     * Accept a message from the public contact form.
     *
     * A filled honeypot gets the same 202 but sends nothing.
     */
    public function store(ContactMessageRequest $request, ContactMailer $mailer): JsonResponse
    {
        if (! $request->isLikelyBot()) {
            $mailer->send(
                $request->string('name')->toString(),
                $request->string('email')->toString(),
                $request->enum('topic', ContactTopic::class) ?? ContactTopic::Support,
                $request->string('message')->trim()->toString(),
            );
        }

        return response()->json([], 202);
    }
}
