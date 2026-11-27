async function request(path, options, baseUrl) {
  const response = await fetch(baseUrl + path, options);
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error ?? "The evidence request failed.");
    error.code = data.code;
    throw error;
  }
  return data;
}

export async function evidenceRequest(signer, id, operation, evidence, baseUrl = "") {
  const path = `/api/evidence/${id}`;
  const challenge = await request(path + "/challenge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ wallet: await signer.getAddress(), operation })
  }, baseUrl);

  const signature = await signer.signMessage(challenge.message);
  return request(path, {
    method: operation === "save" ? "PUT" : "GET",
    headers: {
      "X-Evidence-Nonce": challenge.nonce,
      "X-Evidence-Signature": signature,
      "Content-Type": "application/json"
    },
    body: evidence === undefined ? undefined : JSON.stringify(evidence)
  }, baseUrl);
}
