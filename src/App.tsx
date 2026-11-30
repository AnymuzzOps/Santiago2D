import { useState } from 'react';
import { GameMap } from './components/GameMap';
import { OrthoViewer } from './components/OrthoViewer';
import { RenderedTileViewer } from './components/RenderedTileViewer';

const orthoUrl = import.meta.env.VITE_PREMIUM_ORTHO_URL?.trim();
const tilesEnabled = import.meta.env.VITE_ENABLE_RENDERED_TILE_VIEWER === 'true';

export default function App() {
  const [viewer, setViewer] = useState<'xyz' | 'ortho' | null>(null);

  return (
    <main className="app-shell">
      <GameMap />
      {(tilesEnabled || orthoUrl) && (
        <>
          <div className="tile-switches">
            {tilesEnabled && <button className="tile-switch" aria-expanded={viewer === 'xyz'}
              onClick={() => setViewer(viewer === 'xyz' ? null : 'xyz')}>{viewer === 'xyz' ? 'Cerrar visor WebP' : 'Visor WebP'}</button>}
            {orthoUrl && <button className="tile-switch" aria-expanded={viewer === 'ortho'}
              onClick={() => setViewer(viewer === 'ortho' ? null : 'ortho')}>Escena ortográfica</button>}
          </div>
          {viewer === 'xyz' && <RenderedTileViewer />}
          {viewer === 'ortho' && orthoUrl && <OrthoViewer url={orthoUrl} onClose={() => setViewer(null)} />}
        </>
      )}
    </main>
  );
}
