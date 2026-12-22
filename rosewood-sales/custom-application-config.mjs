export default {
  "name": "Rosewood Sales Dashboard",
  "description": "Role-enforced B2C sales performance, daily trends and site attribution inside Merchant Center.",
  "entryPointUriPath": "${env:ENTRY_POINT_URI_PATH}",
  "cloudIdentifier": "${env:CLOUD_IDENTIFIER}",
  "env": {
    "development": {
      "initialProjectKey": "rosewood-shop-demorosewood-shop-demo"
    },
    "production": {
      "applicationId": "${env:CUSTOM_APPLICATION_ID}",
      "url": "${env:APPLICATION_URL}"
    }
  },
  "oAuthScopes": {
    "view": [
      "view_orders",
      "view_stores",
      "view_payments"
    ],
    "manage": []
  },
  "icon": "${path:@commercetools-frontend/assets/application-icons/graph.svg}",
  "mainMenuLink": {
    "defaultLabel": "Sales Dashboard",
    "labelAllLocales": [
      {
        "locale": "en",
        "value": "Sales Dashboard"
      }
    ],
    "permissions": [
      "ViewRosewoodSalesDashboard"
    ]
  },
  "submenuLinks": []
};
