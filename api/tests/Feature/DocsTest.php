<?php

declare(strict_types=1);

test('every OpenAPI file is served as YAML', function (): void {
    $root  = base_path('docs/openapi/');
    $paths = [...glob($root.'*.yml') ?: [], ...glob($root.'components/*.yml') ?: []];
    $files = array_map(fn (string $path): string => str_replace($root, '', $path), $paths);

    expect($files)->toContain('openapi.yml', 'components/schemas.yml');

    foreach ($files as $file) {
        $response = $this->get('/docs/openapi/'.$file)->assertOk();

        expect($response->headers->get('Content-Type'))->toStartWith('text/yaml');
    }
});

test('other files are not served', function (string $file): void {
    $this->get('/docs/openapi/'.$file)->assertNotFound();
})->with(['missing.yml', 'components/missing.yml', 'index.html', '../../.env', '..%2F..%2F.env']);
