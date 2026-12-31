<?php

declare(strict_types=1);

use App\Contact\ContactTopic;
use App\Contact\Notifications\ContactMessageReceived;
use App\Mcp\Servers\SendocsServer;
use App\Mcp\Tools\GetAboutTool;
use App\Mcp\Tools\GetContactTool;
use App\Mcp\Tools\SearchHelpTool;
use App\Mcp\Tools\SendMessageTool;
use App\Models\User;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Support\Facades\Notification;
use Laravel\Passport\AccessToken;

beforeEach(function (): void {
    Notification::fake();
    config(['app.web_url' => 'https://sendocs.test', 'mail.contact.address' => 'team@sendocs.test']);
    $this->owner  = User::factory()->create(['name' => 'Ada', 'email' => 'ada@example.com']);
    $this->server = SendocsServer::actingAs(
        $this->owner->withAccessToken(new AccessToken(['oauth_scopes' => ['mcp:use', 'mcp:write']])),
    );
});

it('describes Sendocs and its plans', function (): void {
    $this->server->tool(GetAboutTool::class)
        ->assertName('system_get_about')
        ->assertStructuredContentPaths([
            'planLimits.free.0' => '5 requests in total',
            'links.privacy'     => 'https://sendocs.test/privacy',
        ]);
});

it('finds the answer in the FAQ', function (string $query, string $question): void {
    $this->server->tool(SearchHelpTool::class, ['query' => $query])
        ->assertName('system_search_help')
        ->assertStructuredContentPath('results.0.question', $question);
})->with([
    ['how long do links stay active', 'How long does a client link stay active?'],
    ['client link expiry', 'How long does a client link stay active?'],
    ['When does my link expire?', 'How long does a client link stay active?'],
    ['Which files can be uploaded?', 'Which files can clients upload?'],
    ['cancel free plan', 'Is there a free plan, and can I cancel anytime?'],
]);

it('lists the questions when nothing matches', function (): void {
    $this->server->tool(SearchHelpTool::class, ['query' => 'zebra'])
        ->assertStructuredContentPath('results', [])
        ->assertStructuredContentCount(10, 'questions');
});

it('says how to reach the team, without the inbox address', function (): void {
    $this->server->tool(GetContactTool::class)
        ->assertName('system_get_contact')
        ->assertStructuredContentPath('contactPage', 'https://sendocs.test/contact')
        ->assertDontSee('team@sendocs.test');
});

it("sends the message from the owner's own address", function (): void {
    $this->server->tool(SendMessageTool::class, ['topic' => 'other', 'message' => ' I like the new tools. ', 'email' => 'someone@example.com'])
        ->assertName('system_send_message')
        ->assertOk();

    Notification::assertSentOnDemand(
        ContactMessageReceived::class,
        fn (ContactMessageReceived $sent, array $channels, AnonymousNotifiable $notifiable): bool => $notifiable->routes['mail'] === 'team@sendocs.test'
            && $sent->senderEmail                                                                                                === 'ada@example.com'
            && $sent->topic                                                                                                      === ContactTopic::Other
            && $sent->body                                                                                                       === 'I like the new tools.',
    );
});

it('refuses an invalid message', function (array $arguments): void {
    $this->server->tool(SendMessageTool::class, $arguments)->assertHasErrors();

    Notification::assertNothingSent();
})->with([
    'unknown topic' => [['topic' => 'hacking', 'message' => 'A long enough message.']],
    'too short'     => [['topic' => 'other', 'message' => 'Hi']],
]);

it('stops after 5 messages in an hour', function (): void {
    $message = ['topic' => 'support', 'message' => 'A long enough message.'];

    foreach (range(1, 5) as $ignored) {
        $this->server->tool(SendMessageTool::class, $message)->assertOk();
    }

    $this->server->tool(SendMessageTool::class, $message)->assertHasErrors(['Too many messages. Nothing was sent.']);
    Notification::assertSentOnDemandTimes(ContactMessageReceived::class, 5);
});
