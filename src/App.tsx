import { useState } from 'react';
import { GameMap } from './components/GameMap';
import { RenderedTileViewer } from './components/RenderedTileViewer';

const tilesEnabled = import.meta.env.VITE_ENABLE_RENDERED_TILE_VIEWER === 'true';

export default function App() {
  const [showTiles, setShowTiles] = useState(false);

  return (
    <main className="app-shell">
      <GameMap />
      {tilesEnabled && (
        <>
          <button className="tile-switch" aria-expanded={showTiles} onClick={() => setShowTiles(!showTiles)}>
            {showTiles ? 'Cerrar visor WebP' : 'Visor WebP'}
          </button>
          {showTiles && <RenderedTileViewer />}
        </>
      )}
    </main>
  );
}
