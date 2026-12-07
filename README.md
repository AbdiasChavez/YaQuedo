# Ya Quedó

**Del comentario al pago confirmado, en lives, reels y publicaciones de Facebook.**

Ya Quedó convierte los comentarios de un live, reel o publicación de Facebook en pedidos apartados, los cobra con CoDi mediante la API de pey y le entrega al vendedor solo los pedidos ya pagados. Sin anotar a mano y sin validar capturas de pantalla.

Proyecto para el Hackatón México 2026. Ya Quedó no es un producto de pey ni de Banco de México.

## Un cobro real

_Pendiente: capturas fechadas del comentario en el live, la conversación en Messenger, la notificación CoDi en la app del banco y el mensaje "¡Ya quedó!" con la clave de rastreo._

## Qué hace

1. El vendedor abre una venta en el panel (para un live, un reel o una publicación) y vincula sus productos y cada pieza recibe un código corto (#1, #2, #3…).
2. El cliente comenta `QUIERO #3` o, para varias piezas, `QUIERO 2 #3` (la palabra quiero acepta mayúsculas y minúsculas). La pieza se aparta de forma atómica: si dos personas piden la última, solo una la obtiene y la otra pasa a la lista de espera.
3. El bot responde en privado y abre la conversación en Messenger con el pedido, el total y cuánto tiempo se le guarda.
4. El cliente toca **Pagar**, confirma su dirección y su celular, y recibe un cobro CoDi por notificación push en la app de su banco.
5. Cuando llega el webhook firmado de pey, la venta se confirma y el bot responde **"¡Ya quedó!"** con la evidencia: monto, fecha y clave de rastreo, verificable en el CEP de Banxico.

El vendedor decide las reglas de cada venta:

- **Apartado rápido** (por ejemplo, 10 minutos) para pedidos pequeños y **apartado prioritario** hasta el cierre de la venta para pedidos que alcanzan un umbral de piezas, productos distintos o monto.
- **Plazo de pago** después del cierre (máximo 23 horas, por la ventana de 24 horas de Messenger).
- **Prioridad por score** opcional para clientes frecuentes. El score sube con pedidos pagados y baja con vencidos, cancelaciones y sospechas. La prioridad nunca exime de las reglas.
- **Máximo de piezas sin pagar** por cliente.

Además, puede cancelar apartados sin pagar, quitar piezas, bloquear clientes y quitar a alguien de la lista de sospechosos. En **Pagados** ve solo lo que hay que enviar: quién, a dónde, qué y cuánto.

## Pruébalo

- **Simulador del cliente:** `/simulador`. Modo **General** para cualquiera, con banco simulado; modo **Jurado** con la clave de las instrucciones de prueba, donde el cobro CoDi llega de verdad a la app del banco por $0.01. Abre dos pestañas para simular a dos clientes compitiendo por la última pieza (#5 tiene una sola).
- **Panel del vendedor:** `/panel` · contraseña en las instrucciones de prueba.

El simulador usa el mismo servidor, la misma lógica y los mismos cobros CoDi que el bot de Messenger. En modo real, el cobro de $0.01 llega a la app bancaria de quien prueba.

## Qué es solo de la demo

Estos elementos existen para que el jurado pueda probar el proyecto y no forman parte de la implementación real. En la interfaz llevan la etiqueta **SOLO DEMO**.

| Elemento | En la implementación real |
|---|---|
| Simulador web (`/simulador`), sus modos General y Jurado y la clave del jurado | El cliente comenta en un live, reel o publicación de Facebook y paga desde Messenger |
| Opción "simular un cliente con compras anteriores" | El nivel se calcula solo con el historial; el vendedor puede marcar VIP |
| Clientes de ejemplo precargados y la "Venta de demostración" automática | El vendedor crea sus ventas y los clientes llegan solos |
| Cobros limitados a $0.01 (`PEY_MAX_AMOUNT`) | Se cobra el monto real del pedido |
| Cuenta de pruebas de pey como destino del dinero | El dinero llega a la CLABE del vendedor |
| Tope diario de cobros y límite por número | Sin topes artificiales |
| "App bancaria" simulada (solo sin API key) | La notificación llega a la app real del banco |

## Seguridad

**Pagos**
- Un pago solo se confirma con el webhook de pey verificado con [Standard Webhooks](https://www.standardwebhooks.com/) (HMAC-SHA256, tolerancia de 5 minutos). Los avisos repetidos se ignoran por `webhook-id`.
- Además de la firma, el aviso debe coincidir con el cobro: monto, número de operación y referencia. Si algo no coincide, el pedido no se confirma y el panel muestra una alerta.
- Un solo cobro activo por cliente, de 10 minutos. Máximo 3 cobros por pedido; quien los deja vencer pasa a **sospechoso**.
- Si la respuesta de pey no llega, el cobro queda **incierto** y no se reintenta a ciegas.
- Prórroga de gracia: tocar **Pagar** en el último segundo del plazo sigue valiendo; el apartado se extiende solo lo que dura ese cobro.
- Nunca se cancela un pedido mientras el cliente está pagando: la cancelación se aplica al vencer el cobro.
- Un mismo celular no puede usarse en varias cuentas. En la demo hay tope diario de cobros, límite por número, monto máximo de $0.01 e interruptor de emergencia.
- El dinero va directo a la cuenta del vendedor: Ya Quedó no custodia fondos ni cobra comisión.
- Las llamadas a pey pasan por una cola que respeta sus límites de solicitudes.

**Secretos**
- La API key de pey, el secreto del webhook y los datos de Meta viven solo en variables de entorno del servidor. Nunca llegan al navegador ni al repositorio, y gitleaks revisa cada push.
- En producción no hay valores por defecto: sin `PEY_WEBHOOK_SECRET` ningún pago se confirma, sin `ADMIN_PASSWORD` el panel queda deshabilitado y sin `META_APP_SECRET` Messenger rechaza todos los eventos. El panel avisa de cualquier configuración faltante o débil.

**Servidor**
- Límites de peticiones por IP y por sesión (API general, inicio de sesión, registro en el simulador, acciones del bot, webhooks y conexiones en vivo).
- Panel: contraseña comparada en tiempo constante, bloqueo progresivo tras 5 intentos fallidos, cookie `HttpOnly`, `Secure` y `SameSite=Strict`, sesiones de 12 horas y verificación de origen contra CSRF.
- Cabeceras de seguridad: Content-Security-Policy sin scripts en línea, `X-Frame-Options: DENY`, `nosniff`, HSTS y `Referrer-Policy: no-referrer`.
- Validación de todas las entradas, cuerpos de máximo 64 KB, mensajes de error genéricos y todo el texto del usuario escapado al mostrarse.

**Privacidad**
- Aviso de privacidad en `/privacidad` y consentimiento antes de recabar datos.
- En la demo, el panel oculta los celulares y direcciones de quienes prueban el simulador, y los tokens de sesión nunca salen del servidor.

## Cómo está hecho

- Node.js 22, Express y SQLite (`better-sqlite3`, transacciones síncronas para el apartado atómico).
- Páginas en HTML, CSS y JavaScript sin frameworks; actualización en vivo con Server-Sent Events.
- Tipografías Inter y Space Grotesk (SIL Open Font License 1.1), servidas desde el mismo sitio en `public/fonts` junto con sus licencias. No se carga nada de terceros en el navegador.
- El núcleo (catálogo, lives, apartados, lista de espera, cobros, clientes) es independiente del canal. Los canales son adaptadores: `src/channels/messenger.js` y el simulador.

| Pieza | Archivo |
|---|---|
| Apartados, plazos, lista de espera, cierre del live | `src/orders.js` |
| Cobros CoDi, prórroga, sospechosos, conciliación | `src/charges.js` |
| Cliente de la API de pey y verificación de webhooks | `src/pey.js` |
| Conversación del bot | `src/bot.js`, `src/notify.js` |
| Messenger (mensajes, botones, respuestas privadas a comentarios) | `src/channels/messenger.js` |

API de pey usada: `POST /codi/pn` (cobro por notificación push) y el webhook `codi.pn.payment_received`.

## Lo que sigue

- Verificación de negocio y revisión de la app en Meta para abrir el bot al público.
- Cuenta de producción en pey y registro de la CLABE de cada vendedor.
- Conectores de WhatsApp, Instagram Live y TikTok sobre el mismo núcleo.
- Montos de mayoreo por encima del límite por mensaje de CoDi.

## Estado

- Núcleo, simulador y panel: funcionando y probados de punta a punta en modo simulado.
- Cobro real con pey: pendiente de la prueba con la API key.
- Messenger: implementado con la API oficial; pendiente de la prueba con la página de demostración.

## Cómo correrlo

```bash
npm install
cp .env.example .env
npm run dev
```

Sin `PEY_API_KEY`, pey funciona en **modo simulado**: el simulador muestra una "app bancaria" para aceptar el cobro y el servidor procesa un webhook firmado igual que el real.

### Variables de entorno

| Variable | Uso |
|---|---|
| `ADMIN_PASSWORD` | Contraseña del panel del vendedor |
| `SESSION_SECRET` | Firma de la sesión del panel |
| `DEMO_CODE` | Clave del modo jurado del simulador (cobros CoDi reales). Sin ella, en producción solo funciona el modo general |
| `PEY_API_KEY` | API key de pey (sin ella, modo simulado) |
| `PEY_WEBHOOK_SECRET` | Secreto del webhook de pey |
| `PEY_MAX_AMOUNT` | Monto máximo por cobro (0.01 en la demo; 0 = sin tope) |
| `META_PAGE_TOKEN`, `META_APP_SECRET`, `META_APP_ID`, `META_PAGE_ID`, `META_VERIFY_TOKEN` | Messenger |
| `DAILY_CHARGE_CAP`, `PHONE_DAILY_LIMIT` | Límites de la demo |
| `DATA_DIR` | Carpeta de la base de datos |
| `NODE_ENV` | `production` en el servidor: desactiva todos los valores por defecto inseguros |
| `DEMO_MODE` | `1` oculta datos personales de la demo en el panel |
| `CLIENT_DAILY_LIMIT` | Cobros por cliente al día |
| `PUBLIC_URL` | URL pública (en Render se detecta sola) |

### Webhooks

- pey: `https://TU-DOMINIO/webhooks/pey`
- Meta: `https://TU-DOMINIO/webhooks/meta` (token de verificación = `META_VERIFY_TOKEN`; suscribir `messages`, `messaging_postbacks`, `message_echoes` y `feed`). Requiere `META_APP_SECRET` para validar la firma de cada evento.

### Despliegue en Render

El repositorio incluye `render.yaml`. En el plan gratuito el disco no es persistente: al reiniciarse, la base de datos vuelve al estado inicial con el catálogo y el live de demostración.

## Licencia

MIT
