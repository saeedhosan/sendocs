<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\Contact\ContactTopic;
use App\Contact\Services\ContactMailer;
use App\Models\User;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\JsonSchema\Types\Type;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\Rule;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsDestructive;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('system_send_message')]
#[Description("Send the Sendocs team a message from the signed-in owner: feedback, a problem, or a question. Use it only when the owner asks, and show them the text first. The team sees the owner's name and email address, and replies by email.")]
#[IsReadOnly(false)]
#[IsDestructive(false)]
class SendMessageTool extends WriteTool
{
    /** The same ceiling as the public contact form. */
    private const int MESSAGES_PER_HOUR = 5;

    /**
     * Handle the tool request.
     */
    public function handle(Request $request, ContactMailer $mailer): Response
    {
        $input = $request->validate([
            'topic'   => ['required', Rule::enum(ContactTopic::class)],
            'message' => ['required', 'string', 'min:10', 'max:5000'],
        ]);

        /** @var User $owner */
        $owner = $request->user();

        $sent = RateLimiter::attempt(
            'mcp.messages:'.$owner->getKey(),
            self::MESSAGES_PER_HOUR,
            function () use ($mailer, $owner, $input): bool {
                $mailer->send($owner->name, $owner->email, ContactTopic::from($input['topic']), trim((string) $input['message']));

                return true;
            },
            3600,
        );

        return $sent
            ? Response::text('The message was sent. The team replies by email, usually within 1 to 2 business days.')
            : Response::error('Too many messages. Nothing was sent. Try again in an hour.');
    }

    /**
     * Get the tool's input schema.
     *
     * @return array<string, Type>
     */
    public function schema(JsonSchema $schema): array
    {
        return [
            'topic'   => $schema->string()->enum(array_column(ContactTopic::cases(), 'value'))->required()->description('What the message is about. Use "other" for feedback.'),
            'message' => $schema->string()->min(10)->max(5000)->required()->description('The message, in plain text.'),
        ];
    }
}
