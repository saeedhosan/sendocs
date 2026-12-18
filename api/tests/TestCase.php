<?php

namespace Tests;

use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Support\Facades\Auth;
use Stripe\ApiRequestor;
use Tests\Support\FakeStripe;

abstract class TestCase extends BaseTestCase
{
    /** Every Stripe API call in a test goes here; see fakeStripe(). */
    public FakeStripe $stripe;

    protected function setUp(): void
    {
        parent::setUp();

        $this->stripe = new FakeStripe();
        ApiRequestor::setHttpClient($this->stripe);
    }

    protected function tearDown(): void
    {
        ApiRequestor::setHttpClient(null);

        parent::tearDown();
    }

    public function call($method, $uri, $parameters = [], $cookies = [], $files = [], $server = [], $content = null)
    {
        Auth::forgetGuards();

        return parent::call($method, $uri, $parameters, $cookies, $files, $server, $content);
    }
}
