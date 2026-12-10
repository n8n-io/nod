{
	admin off
	auto_https off
	persist_config off
}

(nod_companion) {
	reverse_proxy server:{$PORT:4310} {
		header_up Host {$NOD_COMPANION_AUTHORITY}
		header_up -Cookie
		header_up -Origin
		header_up -Referer
	}
}

https://:4443 {
	tls /tls/cert.pem /tls/key.pem
	@read {
		method GET
		path /api/state /api/channels/cedar/v1/status /api/channels/cedar/v1/attachments /api/channels/cedar/v1/files /api/channels/cedar/v1/commands /api/channels/cedar/v1/questions /api/channels/cedar/v1/approvals /api/channels/cedar/v1/bug-reports /api/channels/cedar/v1/models
	}
	@file {
		method GET
		path_regexp ^/api/channels/cedar/v1/files/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$
	}
	@write {
		method POST
		path /api/channels/cedar/v1/messages /api/channels/cedar/v1/attachments /api/channels/cedar/v1/commands /api/channels/cedar/v1/answers /api/channels/cedar/v1/decisions /api/channels/cedar/v1/approval-settlement /api/channels/cedar/v1/bug-reports
	}
	@proactive_link {
		method GET POST
		path /api/channels/cedar/v1/proactive-link
	}
	@model {
		method PUT
		path /api/channels/cedar/v1/models
	}
	route {
		request_body {
			max_size 52494336
		}
		handle @read {
			import nod_companion
		}
		handle @file {
			import nod_companion
		}
		handle @write {
			import nod_companion
		}
		handle @proactive_link {
			import nod_companion
		}
		handle @model {
			import nod_companion
		}
		respond 404
	}
}
