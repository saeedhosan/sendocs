<?php

declare(strict_types=1);

namespace Database\Seeders;

use App\Models\DocumentRequest;
use App\Models\RequestItem;
use Illuminate\Database\Console\Seeds\WithoutModelEvents;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class DocumentSeeder extends Seeder
{
    use WithoutModelEvents;

    /**
     * Upload a document for every item of the demo user's first request, so it shows up
     * as "complete" instead of "waiting".
     */
    public function run(): void
    {
        $request = DocumentRequest::query()
            ->with('items')
            ->whereRelation('owner', 'email', UserSeeder::DEMO_EMAIL)
            ->orderBy('id')
            ->first();

        if ($request === null) {
            return;
        }

        foreach ($request->items as $item) {
            $this->upload($request, $item);
        }
    }

    private function upload(DocumentRequest $request, RequestItem $item): void
    {
        $name    = Str::slug($item->label).'.pdf';
        $content = File::get(__DIR__.'/files/'.$name);

        $storageKey = $request->getKey().'/'.Str::random(64);
        Storage::put($storageKey, $content, ['ContentType' => 'application/pdf']);

        $item->document()->create([
            'storage_key'   => $storageKey,
            'original_name' => $name,
            'mime_type'     => 'application/pdf',
            'size_bytes'    => strlen($content),
            'sha256'        => hash('sha256', $content),
            'uploaded_at'   => now(),
        ]);
    }
}
