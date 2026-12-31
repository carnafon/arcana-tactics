# Arcana Tactics — Fantasy Battle Chess (8 Jugadores)

Battle chess multijugador online de 8 jugadores inspirado en **Teamfight Tactics (TFT)** y con 16 criaturas 3D inspiradas en **Heroes of Might and Magic**, modeladas y exportadas desde **Blender** a `.glb`.

## Características
- **16 Criaturas 3D (.glb)** generadas con Blender (`blender_scripts/generate_creatures.py`) y renderizadas con Three.js.
- **4 Orígenes** (`Castillo`, `Necrópolis`, `Bastión`, `Infierno`) y **4 Clases** (`Guardián`, `Asaltante`, `Místico`, `Tirador`) con sinergias de **2 / 4**.
- **Multijugador de 8 jugadores** con Socket.IO:
  - Salas privadas con código y enlace de invitación (`?room=CODIGO`).
  - **Matchmaking automático**: si en **60 segundos** no hay 8 jugadores buscando, completa la partida con **bots inteligentes**.
- **Cuentas con Google OAuth** (`GOOGLE_CLIENT_ID`) y modo invitado para pruebas inmediatas.
- **Base de datos Neon PostgreSQL** (`DATABASE_URL`) con migración automática de tablas (`users`, `matches`, `match_players`) y respaldo en memoria para pruebas locales sin configurar BD.
- **Rangos estilo TFT**: `Escudero` → `Aventurero` → `Caballero` → `Paladín` → `Archimago` → `Señor de la Guerra` → `Gran Campeón` → `Soberano Eterno`.
- **Web + Móvil (PWA)**: ratón y teclado (`D` reroll, `F` comprar XP, `E` vender, clic derecho vender) y controles táctiles responsive instalable desde el navegador.

## Ejecución local
```powershell
npm run install:all
npm run build
npm start
```
Abre `http://localhost:3001`.

Para regenerar las figuras 3D desde Blender:
```powershell
& "D:\Blender\blender.exe" --background --python blender_scripts/generate_creatures.py
```

## Despliegue en GitHub + Render + Neon
1. Sube este repositorio a GitHub.
2. Crea un proyecto en **Neon** y copia la cadena `DATABASE_URL`.
3. En **Render**, crea un *Web Service* desde el repo (detecta `render.yaml` automáticamente).
4. Configura en Render las variables de entorno:
   - `DATABASE_URL`: tu URL de Neon PostgreSQL.
   - `GOOGLE_CLIENT_ID`: tu Client ID OAuth 2.0 Web de Google Cloud Console (añade el dominio de Render en *Authorized JavaScript origins*).
   - `JWT_SECRET`: generado automáticamente por Render.
