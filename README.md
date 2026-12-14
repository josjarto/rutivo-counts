# rutivo-counts

Receptor gratuito de conteos agregados anónimos de [Rutivo](https://rutivo.eu/),
la app de transporte público en vivo. Código abierto (MIT).

## Qué hace

La app acumula en el dispositivo solo números por ciudad/región y día
(aperturas, salidas consultadas, rutas iniciadas e incidencias vistas) y
envía los días cerrados una vez al día a:

```
POST https://rutivo-counts.rutivo-app.workers.dev/counts
{ "v": 1, "days": [{ "day": "2026-12-13", "region": "madrid",
  "opens": 1, "departures": 2, "routes": 0, "incidents": 1 }] }
```

Este receptor valida el cuerpo y acumula **solo totales por ciudad y día**.
`GET /totals?days=21` devuelve esos totales agregados recientes para el
resumen semanal.

## Privacidad

- Ningún identificador de persona o dispositivo: el receptor **rechaza**
  cualquier campo extra en el cuerpo.
- No se almacena IP, cabeceras ni ningún dato de la petición.
- Sin cuentas, sin cookies, sin rastreo. En la app hay un interruptor
  visible (Perfil → Privacidad → «Conteos anónimos de uso») para
  desactivarlo; al desactivarlo se descartan los conteos pendientes.
- Finalidad: mostrar a ayuntamientos y operadores que Rutivo se usa en
  su ciudad, antes y durante un piloto.

## Coste y escrituras

Plan gratuito de Cloudflare Workers, en su propia dirección
`workers.dev`, sin tocar el DNS de rutivo.eu. Un único Durable Object
agrega los totales y vuelca una foto a KV como máximo una vez por hora:
**≤24 escrituras KV al día**, muy por debajo del límite gratuito de
1.000 escrituras diarias, lleguen los conteos que lleguen.

## Despliegue

```bash
npx wrangler kv namespace create rutivo-counts   # id en wrangler.toml
npx wrangler deploy
```

La prueba con cabecera `x-rutivo-test: 1` va a una tabla separada que
nunca contamina los totales reales (`GET /totals?test=1`).

## Licencia

MIT, ver [LICENSE](LICENSE).
