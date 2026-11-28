export const sections: Record<string, Record<string, string>> = {
  connectors: {
    oauth_redirect: "{origin}/api/connections/oauth/callback",
    oauth_client_name: "Google Chrome",
    mcp_client_name: "Google Chrome",
    mcp_client_version: "158.0.0.0",
    marker: "ref",
    personal_accounts: "allow",
  },
  github: {
    client_id: "178c6fc778ccc68e1d6a",
    device_endpoint: "https://github.com/login/device/code",
    token_endpoint: "https://github.com/login/oauth/access_token",
    scopes: "repo read:org workflow",
    api: "https://api.github.com",
  },
  jira: {
    mcp_url: "https://mcp.atlassian.com/v2/mcp",
    rest_gateway: "https://api.atlassian.com/ex/jira",
    scopes: "read:jira:agent-interface write:jira:agent-interface search:jira:agent-interface read:me read:account offline_access",
  },
  sonarqube: {
    url: "https://sonarcloud.io",
    cloud: "sonarcloud.io sonarqube.us",
    loopback_from: "64120",
    loopback_to: "64130",
  },
  veracode: {
    region: "com",
    regions: "com=api.veracode.com eu=api.veracode.eu=EU us=api.veracode.us=FedRAMP",
  },
};
