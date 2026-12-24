<?php

declare(strict_types=1);

test('every OpenAPI file is served as YAML', function (): void {
    $files = array_map(basename(...), glob(base_path('docs/openapi/*.yml')) ?: []);

    expect($files)->toContain('openapi.yml');

    foreach ($files as $file) {
        $response = $this->get('/docs/openapi/'.$file)->assertOk();

        expect($response->headers->get('Content-Type'))->toStartWith('text/yaml');
    }
});

test('other files are not served', function (string $file): void {
    $this->get('/docs/openapi/'.$file)->assertNotFound();
})->with(['missing.yml', 'index.html', '../../.env', '..%2F..%2F.env']);
