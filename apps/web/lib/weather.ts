export const cityCoordinates: Record<string, [
    number,
    number
]> = {
    Bengaluru: [12.97, 77.59], Mumbai: [19.08, 72.88], Delhi: [28.61, 77.21],
    Hyderabad: [17.39, 78.49], Pune: [18.52, 73.86], Chennai: [13.08, 80.27]
};
export function weatherSuggestion(temperature: number, precipitation: number) {
    if (!Number.isFinite(temperature) || !Number.isFinite(precipitation))
        return null;
    if (precipitation > 0)
        return 'Rainy day: warm food under ₹300';
    if (temperature >= 30)
        return 'Hot day: a light meal under ₹300';
    if (temperature <= 20)
        return 'Cool day: a warm meal under ₹300';
    return null;
}
