// Lines shown on the pause screen. Short, and either our own or old enough to be in the public domain.
export const QUOTES = [
  { text: 'Well begun is half done.', by: 'Aristotle' },
  { text: 'It is not that we have a short time to live, but that we waste a lot of it.', by: 'Seneca' },
  { text: 'The secret of getting ahead is getting started.', by: 'Mark Twain (attributed)' },
  { text: 'Little by little, a little becomes a lot.', by: 'Tanzanian proverb' },
  { text: 'You don’t have to finish it. You just have to start it.' },
  { text: 'Future you is going to be so glad you did this first.' },
  { text: 'Twenty-five minutes of work beats two hours of dreading it.' },
  { text: 'The feed will still be there. The deadline won’t move.' },
  { text: 'Do the hard thing first and the rest of the night is yours.' },
  { text: 'One assignment. Then decide.' },
]

export const pickQuote = () => QUOTES[Math.floor(Math.random() * QUOTES.length)]
