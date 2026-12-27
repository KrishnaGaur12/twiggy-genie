import { cityCoordinates, weatherSuggestion } from '../../../lib/weather';
export async function GET(request: Request) {
    const city = new URL(request.url).searchParams.get('city') ?? '';
    const coordinates = Object.hasOwn(cityCoordinates, city) ? cityCoordinates[city] : undefined;
    if (!coordinates)
        return Response.json({ code: 'VALIDATION' }, { status: 400 });
    try {
        const [latitude, longitude] = coordinates;
        const response = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,precipitation`, { next: { revalidate: 900 }, signal: AbortSignal.timeout(4000) });
        if (!response.ok)
            throw Error('Weather unavailable');
        const data = await response.json();
        const temperature = data.current?.temperature_2m;
        const precipitation = data.current?.precipitation;
        if (typeof temperature !== 'number' || typeof precipitation !== 'number')
            throw Error('Invalid weather');
        return Response.json({ city, temperature, precipitation, suggestion: weatherSuggestion(temperature, precipitation),
            source: 'Open-Meteo', observed_at: data.current?.time }, { headers: { 'Cache-Control': 'public, max-age=900' } });
    }
    catch {
        return Response.json({ city, suggestion: null, source: 'Open-Meteo', unavailable: true });
    }
}
