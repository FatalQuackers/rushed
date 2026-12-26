// Shapes of tokens and keys, used to refuse saving them into the public repo
export const SECRET = /\b[\w-]{23,28}\.[\w-]{6}\.[\w-]{27,}\b|\bsb_secret_[\w-]{10,}|\bgh[pousr]_\w{20,}|\bgithub_pat_\w{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
